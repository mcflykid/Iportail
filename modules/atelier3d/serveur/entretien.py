"""Carnet d’entretien local, isolé par compte et imprimante."""
from datetime import date, datetime, timezone
from fcntl import flock, LOCK_EX, LOCK_NB
from hashlib import blake2s
import json
import re
import secrets

from atelier.dossiers import lire_fichier_prive, ouvrir_dossier_prive, remplacer_fichier_prive
from fiches_filament import FABRICANT

FICHIER = "entretien.json"
TAILLE_MAX = 2 * 1024 * 1024
MACHINES_MAX = 32
RAPPELS_MAX = 40
HISTORIQUE_MAX = 50
HEURES_MAX = 100_000
UNITES = ("heures", "jours", "kg")
MATERIAUX = ("laiton", "acier_trempe", "autre")
SURFACES = ("pei_texture", "pei_lisse", "autre")
CHAMPS = {
    "rappel": {"id", "nom", "unite", "intervalle", "actif"},
    "retirer": {"id"},
    "intervention": {"id", "note", "heures", "buse_remplacee"},
    "buse": {"materiau", "diametre", "pose"},
    "plateau": {"type", "pose"},
}
MODELES = (
    ("vis-z", "Entretenir la vis de l’axe Z", 90, "jours"),
    ("tiges-y", "Entretenir les tiges de l’axe Y", 30, "jours"),
    ("tiges-x", "Essuyer les tiges de l’axe X", 30, "jours"),
    ("ventilateurs", "Dépoussiérer les ventilateurs", 30, "jours"),
    ("coupe-filament", "Contrôler le coupe-filament", 3, "kg"),
    ("buse-nettoyage", "Nettoyer la buse et inspecter la chaussette", 50, "heures"),
    ("buse-remplacement", "Vérifier ou remplacer la buse", 500, "heures"),
    ("plaque-nettoyage", "Nettoyer la plaque d’impression", 50, "heures"),
    ("plaque-controle", "Vérifier l’état du plateau", 100, "heures"),
)
IDS_MODELES = {modele[0] for modele in MODELES}
FIBRES = re.compile(r"(?:PLA|PETG|ABS|ASA|PA|PA6|PAHT|PC|PET)[ _-](?:CF|GF)", re.I)
SKUS_FIBRES = {sku for fiche in FABRICANT if FIBRES.fullmatch(fiche["nom"]) for sku in fiche["skus"]}


class CarnetModifie(ValueError):
    pass


def _reference(valeur, taille=32):
    return isinstance(valeur, str) and len(valeur) == taille and re.fullmatch(r"[a-f0-9]+", valeur)


def _nombre(valeur, maximum):
    return valeur if type(valeur) in (float, int) and 0 <= valeur <= maximum else None


def cumuls_entretien(statistiques):
    """Convertit les cumuls qualifiés du suivi en unités du carnet."""
    minutes = _nombre(statistiques.get("impressions_minutes"), HEURES_MAX * 60)
    return {"heures": minutes / 60 if minutes is not None else None,
            "kg": _nombre(statistiques.get("filament_kg"), 100_000)}


def _valeur_recente(mesure, instant):
    if not mesure or mesure.get("source") not in ("cloud_http", "cloud_mqtt"):
        return None
    try:
        horodatage = datetime.fromisoformat(mesure.get("horodatage"))
        if horodatage.tzinfo is not None and 0 <= instant - horodatage.timestamp() <= 120:
            return mesure.get("valeur")
    except (TypeError, ValueError):
        pass
    return None


def fibre_chargee(boitiers, instant):
    for boitier in boitiers.values():
        charge = _valeur_recente(boitier["mesures"].get("emplacement_charge"), instant)
        if type(charge) is not int or charge not in range(1, 5):
            continue
        bobine = boitier["emplacements"].get(charge, {})
        if _valeur_recente(bobine.get("occupation"), instant) != "occupe":
            continue
        matiere = _valeur_recente(bobine.get("matiere"), instant)
        sku = _valeur_recente(bobine.get("sku"), instant)
        if (isinstance(matiere, str) and FIBRES.fullmatch(matiere)) or (isinstance(sku, str) and sku in SKUS_FIBRES):
            return True
    return False


def _vierge(revision):
    return {"revision": revision, "buse": None, "plateau": None, "rappels": {
        cle: {"nom": nom, "intervalle": intervalle, "unite": unite, "actif": True, "historique": []}
        for cle, nom, intervalle, unite in MODELES}}


def _reglage_rappel(donnees):
    nom, unite, intervalle, actif = (donnees.get(cle) for cle in ("nom", "unite", "intervalle", "actif"))
    if (not isinstance(nom, str) or not nom.isprintable() or not 1 <= len(nom.strip()) <= 100
            or unite not in UNITES or type(intervalle) is not int or not 1 <= intervalle <= 10_000
            or type(actif) is not bool):
        raise ValueError("Rappel invalide")
    return {"nom": nom.strip(), "unite": unite, "intervalle": intervalle, "actif": actif}


def _jour(valeur):
    if not isinstance(valeur, str) or not re.fullmatch(r"[0-9]{4}-[0-9]{2}-[0-9]{2}", valeur):
        raise ValueError("Jour civil invalide")
    return date.fromisoformat(valeur)


def _piece(type_piece, champs):
    pose = champs.get("pose")
    if pose != "origine" and _jour(pose).year < 2000:
        raise ValueError("Date de pose invalide")
    if type_piece == "buse":
        materiau, diametre = champs.get("materiau"), _nombre(champs.get("diametre"), 2)
        if materiau not in MATERIAUX or diametre is None or diametre < .1 or round(diametre, 2) != diametre:
            raise ValueError("Buse invalide")
        return {"materiau": materiau, "diametre": diametre, "pose": pose}
    if champs.get("type") not in SURFACES:
        raise ValueError("Plateau invalide")
    return {"type": champs["type"], "pose": pose}


def _note(valeur):
    if (not isinstance(valeur, str) or len(valeur) > 500
            or any(ligne and not ligne.isprintable() for ligne in valeur.split("\n"))):
        raise ValueError("Note invalide")
    return valeur.strip()


def _valider(carnet):
    if (not isinstance(carnet, dict) or set(carnet) != {"revision", "buse", "plateau", "rappels"}
            or not _reference(carnet["revision"]) or not isinstance(carnet["rappels"], dict)
            or len(carnet["rappels"]) > RAPPELS_MAX):
        raise ValueError("Carnet invalide")
    for cle, rappel in carnet["rappels"].items():
        if ((cle not in IDS_MODELES and not _reference(cle)) or not isinstance(rappel, dict)
                or set(rappel) != {*CHAMPS["rappel"] - {"id"}, "historique"}):
            raise ValueError("Rappel invalide")
        _reglage_rappel(rappel)
        historique = rappel["historique"]
        if not isinstance(historique, list) or len(historique) > HISTORIQUE_MAX:
            raise ValueError("Historique invalide")
        for intervention in historique:
            if (isinstance(intervention, dict) and set(intervention) == {"instant", "heures", "kg", "note"}
                    and _nombre(intervention["instant"], 4_102_444_800) is not None):
                # Carnet écrit par #483, sans jour civil : on reprend le jour UTC qu’il affichait.
                intervention["jour"] = datetime.fromtimestamp(intervention["instant"], timezone.utc).date().isoformat()
            if (not isinstance(intervention, dict) or set(intervention) != {"instant", "jour", "heures", "kg", "note"}
                    or _nombre(intervention["instant"], 4_102_444_800) is None
                    or any(intervention[cle] is not None and _nombre(intervention[cle], 100_000) is None
                           for cle in ("heures", "kg"))):
                raise ValueError("Intervention invalide")
            _note(intervention["note"])
            _jour(intervention["jour"])
    for cle in ("buse", "plateau"):
        piece = carnet[cle]
        if piece is not None:
            if (not isinstance(piece, dict) or set(piece) != {*CHAMPS[cle], "heures_pose"}
                    or piece["heures_pose"] is not None and _nombre(piece["heures_pose"], 100_000) is None):
                raise ValueError("Pièce invalide")
            _piece(cle, piece)
    return carnet


def _lire(dossier):
    brut = lire_fichier_prive(dossier, FICHIER, TAILLE_MAX)
    if brut is None:
        return {}
    contenu = json.loads(brut)
    if (not isinstance(contenu, dict) or set(contenu) != {"version", "machines"}
            or type(contenu["version"]) is not int or contenu["version"] != 1
            or not isinstance(contenu["machines"], dict) or len(contenu["machines"]) > MACHINES_MAX
            or not all(_reference(cle, 64) for cle in contenu["machines"])):
        raise ValueError("Carnet invalide")
    return contenu["machines"]


def _ecart(courant, precedent):
    return courant - precedent if courant is not None and precedent is not None and courant >= precedent else None


def _vue(carnet, cumuls, aujourdhui, fibre):
    rappels = []
    for identifiant, rappel in carnet["rappels"].items():
        unite = rappel["unite"]
        historique = rappel["historique"]
        dernier = historique[-1] if historique else {}
        if unite == "jours":
            ecart = (aujourdhui - _jour(dernier["jour"])).days if historique else None
            ecoule = ecart if ecart is not None and ecart >= 0 else None
        else:
            ecoule = _ecart(cumuls.get(unite), dernier.get(unite))
        raccourci = fibre and identifiant == "buse-remplacement" and rappel["actif"]
        seuil = (rappel["intervalle"] + 1) // 2 if raccourci else rappel["intervalle"]
        etat = ("desactive" if not rappel["actif"] else "inconnu" if ecoule is None else
                "a_faire" if ecoule >= seuil else "bientot" if ecoule >= .8 * seuil else "a_jour")
        rappels.append({"id": identifiant, **rappel, "intervalle_applique": seuil, "ecoule": ecoule, "etat": etat})
    pieces = {}
    for cle in ("buse", "plateau"):
        piece = carnet[cle]
        pieces[cle] = ({**piece, "heures_usage": _ecart(cumuls.get("heures"), piece["heures_pose"])}
                       if piece is not None else None)
    return {"revision": carnet["revision"], "aujourdhui": aujourdhui.isoformat(), "cumuls": cumuls, "rappels": rappels,
            "a_faire": sum(rappel["etat"] == "a_faire" for rappel in rappels), **pieces}


def _appliquer(carnet, action, champs, cumuls, instant, jour):
    if action in ("buse", "plateau"):
        piece = _piece(action, champs)
        pose = piece["pose"]
        if pose != "origine" and pose > jour:
            raise ValueError("Date de pose future")
        avant = carnet[action]
        heures_pose = (avant["heures_pose"] if avant and avant["pose"] == pose else
                       0 if pose == "origine" else cumuls.get("heures") if pose == jour else None)
        carnet[action] = {**piece, "heures_pose": heures_pose}
        return

    rappels = carnet["rappels"]
    cle = champs["id"]
    if cle is not None and (not isinstance(cle, str) or cle not in rappels):
        raise ValueError("Rappel indisponible")
    if action == "rappel":
        valeurs = _reglage_rappel(champs)
        if cle is None:
            if len(rappels) >= RAPPELS_MAX:
                raise ValueError("Trop de rappels")
            rappels[secrets.token_hex(16)] = {**valeurs, "historique": []}
        else:
            rappels[cle].update(valeurs)
    elif cle is None:
        raise ValueError("Rappel indisponible")
    elif action == "retirer":
        del rappels[cle]
    else:
        _intervention(carnet, cle, champs, cumuls, instant, jour)


def _intervention(carnet, cle, champs, cumuls, instant, jour):
    rappel = carnet["rappels"][cle]
    heures, kg = cumuls.get("heures"), cumuls.get("kg")
    note = _note(champs["note"])
    declarees = champs["heures"]
    borne_heures = HEURES_MAX if heures is None else heures
    if declarees is not None and (rappel["unite"] != "heures" or _nombre(declarees, borne_heures) is None):
        raise ValueError("Compteur d’intervention invalide")
    remplacee = champs["buse_remplacee"]
    if type(remplacee) is not bool or remplacee and (cle != "buse-remplacement" or carnet["buse"] is None):
        raise ValueError("Remplacement indisponible")
    position = heures if declarees is None else declarees
    evenement = {"instant": instant, "jour": jour, "heures": position, "kg": kg, "note": note}
    rappel["historique"] = [*rappel["historique"], evenement][-HISTORIQUE_MAX:]
    if remplacee:
        carnet["buse"].update(pose=jour, heures_pose=position)


class CarnetEntretien:
    def __init__(self, prive):
        self.prive = prive
        self.cle_revision = secrets.token_bytes(32)

    def _nouveau(self, cle):
        return _vierge(blake2s(cle.encode(), key=self.cle_revision, digest_size=16).hexdigest())

    def lire(self, cle, cumuls, jour, *, fibre=False):
        if not _reference(cle, 64):
            raise ValueError("Imprimante indisponible")
        aujourdhui = _jour(jour)
        with ouvrir_dossier_prive(self.prive) as dossier:
            carnet = _lire(dossier).get(cle)
        return _vue(_valider(carnet) if carnet is not None else self._nouveau(cle), cumuls, aujourdhui, fibre)

    def modifier(self, cle, donnees, cumuls, instant, jour, *, fibre=False):
        if not _reference(cle, 64) or not isinstance(donnees, dict):
            raise ValueError("Modification invalide")
        aujourdhui = _jour(jour)
        action, revision = donnees.get("action"), donnees.get("revision")
        if (not isinstance(action, str) or action not in CHAMPS
                or set(donnees) != {"action", "revision", *CHAMPS[action]}
                or not _reference(revision)):
            raise ValueError("Modification invalide")
        with ouvrir_dossier_prive(self.prive) as dossier:
            flock(dossier, LOCK_EX | LOCK_NB)
            machines = _lire(dossier)
            if cle in machines:
                carnet = _valider(machines[cle])
            elif len(machines) < MACHINES_MAX:
                carnet = self._nouveau(cle)
            else:
                raise ValueError("Carnet plein")
            if carnet["revision"] != revision:
                raise CarnetModifie("Carnet modifié")
            _appliquer(carnet, action, donnees, cumuls, instant, jour)
            carnet["revision"] = secrets.token_hex(16)
            machines[cle] = carnet
            contenu = json.dumps({"version": 1, "machines": machines}, ensure_ascii=False, separators=(",", ":")).encode()
            if len(contenu) > TAILLE_MAX:
                raise ValueError("Carnet plein")
            remplacer_fichier_prive(dossier, FICHIER, contenu)
        return _vue(carnet, cumuls, aujourdhui, fibre)
