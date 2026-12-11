"""Corrélation MQTT et références du stockage de l’imprimante."""

import asyncio
import base64
import hashlib
import re
from collections import Counter
from dataclasses import dataclass
from datetime import datetime, timezone
import time

from fichiers_cloud import entier, nom_sur, fichiers_trier
from apercu_impression import TAILLE_PNG_MAX

SOURCES = ("interne", "usb")
ORDRES = {
    ("lire", "interne"): (103, "listLocal"),
    ("lire", "usb"): (101, "listUdisk"),
    ("apercu", "interne"): (1239, "fileDetails"),
    ("apercu", "usb"): (1239, "fileDetails"),
    ("supprimer", "interne"): (104, "deleteLocal"),
    ("supprimer", "usb"): (102, "deleteUdisk"),
}
ACTIONS = {rapport for _, rapport in ORDRES.values()}
PROFONDEUR = 12
TAILLE_DOSSIER = 500
TAILLE_RAPPORT_APERCU = 720 * 1024
CACHE_S = 60
APERCUS_MAX = 16


def dimensions_jpeg(contenu):
    if not contenu.startswith(b"\xff\xd8") or not contenu.endswith(b"\xff\xd9"):
        return ()
    curseur = 2
    while curseur + 4 <= len(contenu) and contenu[curseur] == 255:
        marqueur = contenu[curseur + 1]
        longueur = int.from_bytes(contenu[curseur + 2:curseur + 4], "big")
        if longueur < 2 or curseur + 2 + longueur > len(contenu):
            return ()
        if marqueur in (192, 193, 194) and longueur >= 8:
            return tuple(int.from_bytes(contenu[i:i + 2], "big") for i in (curseur + 5, curseur + 7))
        if marqueur == 218:
            return ()
        curseur += 2 + longueur
    return ()


def decoder_apercu(rapport):
    if rapport.get("state") not in ("done", "success"):
        return None
    donnees = rapport.get("data")
    if not isinstance(donnees, dict):
        return None
    details = donnees.get("file_details")
    if isinstance(details, dict):
        donnees = details
    for cle in ("png_image", "thumbnail"):
        valeur = donnees.get(cle)
        if not isinstance(valeur, str) or not 1 <= len(valeur) <= TAILLE_RAPPORT_APERCU:
            continue
        try:
            image = base64.b64decode(valeur, validate=True)
        except ValueError:
            continue
        if not 33 <= len(image) <= TAILLE_PNG_MAX:
            continue
        if image.startswith(b"\x89PNG\r\n\x1a\n\0\0\0\x0dIHDR"):
            format_image = "png"
            dimensions = tuple(int.from_bytes(image[i:i + 4], "big") for i in (16, 20))
        else:
            format_image = "jpeg"
            dimensions = dimensions_jpeg(image)
        if dimensions and all(1 <= dim <= 1024 for dim in dimensions):
            return format_image, image
    return None


def segment_admis(nom):
    return bool(nom_sur(nom, 240) and nom == nom.strip() and ":" not in nom and nom.isprintable())


def chemin_apercu(nom):
    if not isinstance(nom, str) or len(nom) > (PROFONDEUR + 1) * 241:
        return None
    segments = tuple(nom.removeprefix("/").split("/"))
    if len(segments) <= PROFONDEUR + 1 and all(segment_admis(segment) for segment in segments):
        return segments
    return None


def format_lancement_stockage(source, nom):
    if source not in SOURCES or not segment_admis(nom):
        return False
    suffixe = nom.casefold()
    return suffixe.endswith(".gcode") or (source == "interne" and suffixe.endswith(".gcode.3mf"))


def ordre_fichier(action, source, dossier, nom=None):
    contrat = ORDRES.get((action, source))
    if (contrat is None or not isinstance(dossier, tuple) or len(dossier) > PROFONDEUR
            or not all(segment_admis(segment) for segment in dossier)
            or (nom is not None if action == "lire" else not segment_admis(nom))):
        raise ValueError("Ordre de stockage hors contrat")
    chemin = "/".join(dossier) or "/"
    if action == "apercu":
        donnees = {"root": "local" if source == "interne" else "udisk",
                   "filename": "/".join((*dossier, nom)), "plate_index": 0}
    elif action == "supprimer":
        donnees = {"path": chemin, "filename": nom, "filetype": -1}
    else:
        donnees = {"path": chemin}
    return (*contrat, donnees)


def identifiant_rapport(valeur):
    if type(valeur) not in (str, int):
        return None
    texte = str(valeur)
    return texte if re.fullmatch(r"[a-zA-Z0-9._:-]{1,128}", texte) else None


class RapportsFichiers:
    """Réservé à la boucle du lecteur et à sa connexion MQTT courante."""

    def __init__(self):
        self.attente = None

    def couper(self):
        if self.attente and not self.attente.reponse.done():
            self.attente.reponse.set_result(None)

    def recevoir(self, connexion, rapport):
        attente = self.attente
        if (attente is None or attente.connexion is not connexion or attente.reponse.done()
                or rapport.get("type") != "file" or rapport.get("action") != attente.action):
            return
        identifiant = identifiant_rapport(rapport.get("msgid"))
        if identifiant is None:
            return
        if attente.identifiant == identifiant:
            attente.reponse.set_result(rapport)
        elif attente.identifiant is None:
            attente.precoces.setdefault(identifiant, rapport)
            if len(attente.precoces) > 8:
                attente.precoces.pop(next(iter(attente.precoces)))

    async def demander(self, connexion, action, envoyer, delai=22):
        if self.attente is not None or connexion is None or action not in ACTIONS:
            raise ValueError("Consultation de l’imprimante indisponible")
        attente = AttenteFichier(connexion, action, asyncio.get_running_loop().create_future(), {})
        self.attente = attente
        try:
            async with asyncio.timeout(delai):
                attente.identifiant = identifiant_rapport(await envoyer())
                if attente.identifiant is None:
                    raise ValueError("Réponse Cloud invalide")
                if not attente.reponse.done() and attente.identifiant in attente.precoces:
                    attente.reponse.set_result(attente.precoces[attente.identifiant])
                rapport = await attente.reponse
                if rapport is None:
                    raise ValueError("Connexion MQTT modifiée")
                return rapport
        finally:
            self.attente = None


@dataclass
class AttenteFichier:
    connexion: object
    action: str
    reponse: asyncio.Future
    precoces: dict
    identifiant: str | None = None


@dataclass(frozen=True)
class FichierImprimante:
    dossier: tuple[str, ...]
    nom: str
    octets: int | None
    ajoute: int | None
    duree_estimee: float | None = None


class CatalogueImprimante:
    def __init__(self, cle):
        self.cle = cle
        self.dossiers = {}
        self.fichiers = {}
        self.vues = {}
        self.apercus = {}

    def reference(self, source, chemin):
        valeur = (source + "/" + "/".join(chemin)).encode()
        return hashlib.blake2s(valeur, key=self.cle, digest_size=16).hexdigest()

    def dossier(self, source, reference):
        if source not in SOURCES:
            return None
        if reference == "racine":
            return ()
        return self.dossiers.get(source, {}).get(reference)

    def fichier(self, source, reference):
        return self.fichiers.get(source, {}).get(reference)

    def vider(self):
        self.dossiers.clear()
        self.fichiers.clear()
        self.vues.clear()
        self.apercus.clear()

    def projeter(self, source, chemin, enregistrements):
        if source not in SOURCES or not isinstance(enregistrements, list) or len(enregistrements) > TAILLE_DOSSIER:
            raise ValueError("Dossier de l’imprimante invalide")
        dossiers = {self.reference(source, chemin[:niveau]): chemin[:niveau] for niveau in range(1, len(chemin) + 1)}
        fichiers = {}
        candidats = []
        for entree in enregistrements:
            if not isinstance(entree, dict):
                continue
            nom, dossier = entree.get("filename"), entree.get("is_dir")
            if not segment_admis(nom) or type(dossier) not in (bool, int) or dossier not in (0, 1):
                continue
            candidats.append((nom, dossier, entree))
        repetitions = Counter(nom for nom, _, _ in candidats)
        lignes = []
        for nom, dossier, entree in candidats:
            if repetitions[nom] != 1:
                continue
            cible = (*chemin, nom)
            reference = self.reference(source, cible)
            if dossier:
                if len(cible) > PROFONDEUR:
                    continue
                dossiers[reference] = cible
                lignes.append({"reference": reference, "nom": nom, "dossier": True})
            else:
                octets = entier(entree.get("size"), 2**53 - 1)
                ajoute = entier(entree.get("timestamp"), 2**53 - 1)
                estimee = entier(entree.get("estimated_time_s"), 31_536_000)
                duree = estimee / 60 if estimee is not None else None
                fichiers[reference] = FichierImprimante(chemin, nom, octets, ajoute, duree)
                ajoute_affiche = ajoute if ajoute is not None and ajoute <= 253_402_300_799 else None
                lignes.append({"reference": reference, "nom": nom, "dossier": False, "octets": octets,
                               "ajoute_le": datetime.fromtimestamp(ajoute_affiche, timezone.utc).isoformat()
                               if ajoute_affiche else None,
                               "duree_estimee": duree})
        self.dossiers[source] = dossiers
        self.fichiers[source] = fichiers
        cle_vue = source, chemin
        if len(self.vues) >= 16 and cle_vue not in self.vues:
            self.vues.pop(next(iter(self.vues)))
        self.vues[cle_vue] = (time.monotonic() + CACHE_S, lignes)
        for reference in tuple(self.apercus):
            if reference not in fichiers:
                self.apercus.pop(reference, None)
        return lignes

    def vue_en_cache(self, source, reference, recherche="", tri="nom"):
        chemin = self.dossier(source, reference)
        cache = self.vues.get((source, chemin)) if chemin is not None else None
        if cache is None or cache[0] <= time.monotonic():
            return None
        lignes = fichiers_trier(cache[1], recherche, tri)
        navigation = [{"reference": self.reference(source, chemin[:niveau]), "nom": nom}
                      for niveau, nom in enumerate(chemin, 1)]
        return {"etat": "disponible", "navigation": navigation, "entrees": lignes}

    def noter_apercu(self, reference, apercu):
        if not reference or not apercu:
            return
        if len(self.apercus) >= APERCUS_MAX and reference not in self.apercus:
            self.apercus.pop(next(iter(self.apercus)))
        self.apercus[reference] = (time.monotonic() + CACHE_S, apercu)

    def apercu_en_cache(self, source, reference):
        cache = self.apercus.get(reference)
        if not cache or cache[0] <= time.monotonic() or self.fichier(source, reference) is None:
            self.apercus.pop(reference, None)
            return None
        return cache[1]
