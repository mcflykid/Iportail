# SPDX-License-Identifier: GPL-3.0-or-later
"""Boîte de notifications du compte Anycubic (#227) : normalisation pure, sans échange réseau.

Deux journaux coexistent côté Cloud : celui du slicer (``/farm/message/list``, identifiants propres) et le journal
historique (``/v2/message/getMessages``). Leurs identifiants ne sont jamais exposés : le navigateur reçoit une clé
opaque signée avec un secret de processus, que seule la table du lecteur sait résoudre.
"""
import hashlib
import hmac
import os
import re
import unicodedata
from collections import OrderedDict
from datetime import datetime, timezone

TAILLE_PAGE = 20
MAX_TOTAL = 5000
MAX_CLES = 1000
MAX_SELECTION = 100
_MAX_TIMESTAMP = 4102444800
_MAX_COMPTEUR = 2**31 - 1
SOURCES = ("slicer", "historique")
RESULTATS = ("terminee", "arretee", "echec", "pause", "info")

# Titres anglais connus du journal historique ; toute autre valeur devient « info ».
_TITRES = {
    "print complete": "terminee", "print completed": "terminee", "print to terminate": "arretee",
    "print failed": "echec", "print to paused": "pause",
}
# Raisons connues traduites ; les autres sont gardées telles quelles, bornées et sans caractères de contrôle.
_RAISONS = {
    "user initiated": "Pause demandée par l’utilisateur",
    "abnormal consumables, please reload consumables": "Problème de filament. Rechargez le filament.",
}
_REPETITIONS = {"print complete", "print completed", "printing completed", "impression terminée"}
_ILLISIBLES = {"the printer cannot parse the file", "the device cannot parse the file"}


def texte(valeur, longueur):
    """Texte Cloud affichable : NFC, sans caractère de contrôle ni format, espaces réduits, borné."""
    if not isinstance(valeur, str):
        return ""
    propre = "".join(c if unicodedata.category(c)[0] != "C" else " " for c in unicodedata.normalize("NFC", valeur))
    return re.sub(r"\s+", " ", propre).strip()[:longueur]


def compteur(valeur):
    """Compteur Cloud entier et borné, y compris sous sa forme de chaîne décimale historique."""
    if isinstance(valeur, str) and re.fullmatch(r"[0-9]{1,10}", valeur):
        valeur = int(valeur)
    return valeur if type(valeur) is int and 0 <= valeur <= _MAX_COMPTEUR else None


def identifiant(valeur):
    """Identifiant Cloud strictement positif ; booléens, flottants et textes arbitraires écartés."""
    if isinstance(valeur, str) and re.fullmatch(r"[1-9][0-9]{0,15}", valeur):
        valeur = int(valeur)
    return valeur if type(valeur) is int and 0 < valeur < 2**53 else None


def code_erreur(valeur):
    """Code d’erreur numérique de 1 à 99 999 ; 200 est l’événement « terminée », pas une erreur."""
    code = compteur(valeur)
    return code if code is not None and 1 <= code <= 99999 and code != 200 else None


def date_iso(valeur):
    secondes = compteur(valeur)
    if secondes is None or not 0 < secondes <= _MAX_TIMESTAMP:
        return None
    return datetime.fromtimestamp(secondes, timezone.utc).isoformat(timespec="seconds")


def resultat(ligne):
    statut = compteur(ligne.get("print_status"))
    if statut == 2 or compteur(ligne.get("alarm_code")) == 200:
        return "terminee"
    if statut == 3:
        return "arretee"
    titre = ligne.get("title")
    return _TITRES.get(titre.strip().casefold(), "info") if isinstance(titre, str) else "info"


def raison(ligne, etat, code):
    for valeur in (ligne.get("reason_desc"), ligne.get("reason")):
        brute = texte(valeur, 300)
        cle = brute.casefold().rstrip(". ")
        if not brute or brute.isdigit() or (etat == "terminee" and cle in _REPETITIONS):
            continue
        if code == 10115 and cle in _ILLISIBLES:
            return ""
        return _RAISONS.get(cle, brute)
    return ""


def entree(ligne, imprimantes=None):
    """Projette une ligne Cloud normalisée vers une entrée affichable, sans identifiant brut.

    ``imprimantes`` associe les identifiants du parc à leur nom affiché ; une imprimante absente du parc
    garde le nom transmis par le Cloud, borné.
    """
    etat = resultat(ligne)
    code = code_erreur(ligne.get("alarm_code")) or code_erreur(ligne.get("reason_id"))
    imprimante = identifiant(ligne.get("printer_id"))
    nom_imprimante = (imprimantes or {}).get(imprimante) or texte(ligne.get("printer_name"), 100) or "Imprimante"
    lu = ligne.get("read")
    return {
        "resultat": etat,
        "nom": texte(ligne.get("project_name"), 300) or "Impression sans nom",
        "imprimante": nom_imprimante,
        "date": date_iso(ligne.get("create_time")),
        "lu": None if type(lu) is not int else lu != 0,
        "code_erreur": code,
        "raison": raison(ligne, etat, code),
    }


def ligne_slicer(element):
    """Ramène un élément du journal du slicer à la forme commune ; ``None`` si l’identifiant manque."""
    if not isinstance(element, dict) or identifiant(element.get("id")) is None:
        return None
    imprimantes = element.get("printer_list")
    imprimante = imprimantes[0] if isinstance(imprimantes, list) and len(imprimantes) == 1 else None
    imprimante = imprimante if isinstance(imprimante, dict) else {}
    horodatage = element.get("latest_time")
    if date_iso(horodatage) is None:
        horodatage = element.get("created_time")
    return {
        "id": identifiant(element["id"]),
        "project_name": element.get("task_name"),
        "printer_name": imprimante.get("name") or element.get("device_type"),
        "printer_id": imprimante.get("printer_id"),
        "alarm_code": element.get("alarm_code"),
        "create_time": horodatage,
        "read": element.get("status"),
        "reason_desc": element.get("reason_desc"),
    }


def ligne_historique(element):
    if not isinstance(element, dict) or identifiant(element.get("id")) is None:
        return None
    return {**element, "id": identifiant(element["id"])}


def reponse_valide(reponse):
    return isinstance(reponse, dict) and reponse.get("code") == 1 and isinstance(reponse.get("data"), list)


def non_lus_slicer(reponse):
    donnees = reponse.get("data") if isinstance(reponse, dict) and reponse.get("code") == 1 else None
    return compteur(donnees.get("unread_total")) if isinstance(donnees, dict) else None


def compteurs_historique(reponse):
    """Renvoie (total, non lus) du type 1 de ``/v2/message/getMessageCount``."""
    donnees = reponse.get("data") if isinstance(reponse, dict) and reponse.get("code") == 1 else None
    ligne = next((l for l in donnees if isinstance(l, dict) and l.get("type") == 1), {}) \
        if isinstance(donnees, list) else {}
    return compteur(ligne.get("count")), compteur(ligne.get("newcount"))


def total_slicer(reponse):
    pagination = reponse.get("pageData") if isinstance(reponse, dict) else None
    return compteur(pagination.get("total")) if isinstance(pagination, dict) else None


class TableCles:
    """Clés opaques ↔ (source, identifiant). Bornée, vidée à chaque changement de compte ou de session."""

    def __init__(self, secret=None):
        self.secret = secret or os.urandom(32)
        self.table = OrderedDict()

    def cle(self, source, numero):
        if source not in SOURCES:
            raise ValueError("Source de notification inconnue")
        signature = hmac.new(self.secret, f"{source}:{numero}".encode(), hashlib.blake2s).hexdigest()[:32]
        self.table[signature] = (source, numero)
        self.table.move_to_end(signature)
        while len(self.table) > MAX_CLES:
            self.table.popitem(last=False)
        return signature

    def resoudre(self, cles):
        """Résout une sélection de clés d’une même source ; ``None`` si une seule est inconnue."""
        if not isinstance(cles, list) or not 1 <= len(cles) <= MAX_SELECTION or len(set(map(str, cles))) != len(cles):
            return None
        trouvees = [self.table.get(c) if isinstance(c, str) and re.fullmatch(r"[0-9a-f]{32}", c) else None
                    for c in cles]
        if any(t is None for t in trouvees) or len({source for source, _ in trouvees}) != 1:
            return None
        return trouvees[0][0], [numero for _, numero in trouvees]

    def oublier(self, source, numeros):
        retires = set(numeros)
        for signature, valeur in list(self.table.items()):
            if valeur[0] == source and valeur[1] in retires:
                del self.table[signature]

    def vider(self):
        self.table.clear()


def page(source, reponse, numero, cles, imprimantes=None, non_lus=None, total=None):
    """Page normalisée d’un journal ; lève ``ValueError`` si le format est inconnu."""
    if not reponse_valide(reponse) or len(reponse["data"]) > TAILLE_PAGE:
        raise ValueError("Journal des notifications illisible")
    lecture = ligne_slicer if source == "slicer" else ligne_historique
    lignes = [l for l in map(lecture, reponse["data"]) if l is not None]
    if reponse["data"] and not lignes:
        raise ValueError("Journal des notifications illisible")
    if source == "slicer":
        total = total_slicer(reponse)
    elements = [{**entree(l, imprimantes), "cle": cles.cle(source, l["id"])} for l in lignes]
    return {
        "source": source,
        "page": numero,
        "notifications": elements,
        "non_lus": non_lus,
        "suite": numero * TAILLE_PAGE < total if total is not None else len(reponse["data"]) == TAILLE_PAGE,
    }


class CollecteIds:
    """Rassemble tous les identifiants du journal du slicer avant « Tout effacer ».

    Chaque page doit annoncer le même total, ne rien répéter et contenir exactement le nombre attendu :
    au moindre écart, rien n’est envoyé.
    """

    def __init__(self):
        self.ids = set()
        self.attendu = None

    def ajouter(self, reponse):
        """Ajoute une page ; renvoie ``True`` quand la collecte est complète, lève ``ValueError`` sinon."""
        if not reponse_valide(reponse):
            raise ValueError("Collecte incomplète")
        total = total_slicer(reponse)
        if self.attendu is None:
            self.attendu = total
        lignes = reponse["data"]
        ids = {i for l in lignes if isinstance(l, dict) and (i := identifiant(l.get("id")))}
        if (total is None or total > MAX_TOTAL or total != self.attendu
                or len(lignes) != min(TAILLE_PAGE, total - len(self.ids))
                or len(lignes) != len(ids) or self.ids & ids):
            raise ValueError("Collecte incomplète")
        self.ids |= ids
        return len(self.ids) == total


def corps_mutation(source, action, numeros):
    """Point d’accès et corps d’une mutation de compte ; ``action`` vaut « lire » ou « effacer »."""
    numeros = sorted(set(numeros))
    if action not in ("lire", "effacer") or source not in SOURCES or not numeros:
        raise ValueError("Mutation inconnue")
    if source == "slicer":
        chemin = "/farm/message/read" if action == "lire" else "/farm/message/bulkDelete"
        return chemin, {"message_ids": numeros, "aggregate_mode": 0}
    if action == "effacer":
        return "/v2/message/delete", {"ids": numeros}
    if len(numeros) != 1:
        raise ValueError("Le journal historique marque une notification à la fois")
    return "/v2/message/setReadById", {"id": numeros[0]}


def confirmee(reponse):
    return isinstance(reponse, dict) and reponse.get("code") == 1
