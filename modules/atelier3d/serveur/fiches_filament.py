# SPDX-License-Identifier: GPL-3.0-or-later
"""Catalogue hors ligne et fiches locales sans chemin ni URL fournis par le client."""
import base64
import binascii
import hashlib
import json
import os
import re
import secrets
from contextlib import contextmanager
from pathlib import Path
from threading import Lock

from atelier.dossiers import lire_fichier_prive, ouvrir_dossier_prive, remplacer_fichier_prive

FICHIER = "fiches-filament.json"
FICHES_MAX = 24
TAILLE_PHOTO = 104 * 1024
TAILLE_REQUETE = 144 * 1024
TAILLE_FICHIER = FICHES_MAX * TAILLE_REQUETE + 1024
PNG = b"\x89PNG\r\n\x1a\n"
SKU = re.compile(r"[A-Z0-9][A-Z0-9-]{0,39}")
ID = re.compile(r"(?:fab-)?[a-f0-9]{32}")
CONSEILS = {
    "PLA Basic": ("45–50 °C pendant 6–8 h", "https://eu.anycubic.com/products/pla-filament"),
    "PLA Basic Refill": ("45–50 °C pendant 6–8 h", "https://eu.anycubic.com/products/pla-basic-refill"),
    "PETG": ("55–65 °C pendant 6–8 h", "https://eu.anycubic.com/products/petg"),
    "PETG Translucent": ("55–65 °C pendant 6–8 h", "https://eu.anycubic.com/products/petg-translucent"),
    "PLA+ Refill": ("45–50 °C pendant 6–8 h", "https://eu.anycubic.com/products/pla-refill"),
}
FABRICANT = [
    {"id": "fab-" + hashlib.sha256(nom.encode()).hexdigest()[:32],
     "nom": nom, "skus": skus, "conseil": CONSEILS.get(nom, (None, None))[0],
     "source": CONSEILS.get(nom, (None, None))[1], "locale": False}
    for nom, skus in json.loads(Path(__file__).with_name("sku-filaments.json").read_text()).items()
]


def rapprochement(rfid, sku, locales):
    if rfid is not True:
        return {"etat": "manuel" if rfid is False else "non_signale"}
    if not sku:
        return {"etat": "sans_reference"}
    profils = ([fiche for fiche in FABRICANT if sku in fiche["skus"]] +
               [fiche for fiche in locales if fiche["sku"] == sku])
    if len(profils) != 1:
        return {"etat": "ambigu" if profils else "inconnu"}
    return {"etat": "exact", "id": profils[0]["id"], "nom": profils[0]["nom"], "sku": sku}


def photo_png(valeur):
    if not isinstance(valeur, str) or len(valeur) > (TAILLE_PHOTO + 2) // 3 * 4:
        raise ValueError("Photo invalide")
    try:
        contenu = base64.b64decode(valeur, validate=True)
    except binascii.Error:
        raise ValueError("Photo invalide") from None
    if not 33 <= len(contenu) <= TAILLE_PHOTO or not contenu.startswith(PNG):
        raise ValueError("Photo invalide")
    resultat = bytearray(PNG)
    types = set()
    offset = len(PNG)
    while offset + 12 <= len(contenu):
        taille = int.from_bytes(contenu[offset:offset + 4], "big")
        fin = offset + taille + 12
        if fin > len(contenu):
            break
        etiquette = contenu[offset + 4:offset + 8]
        if binascii.crc32(contenu[offset + 4:fin - 4]) != int.from_bytes(contenu[fin - 4:fin], "big"):
            break
        if offset == len(PNG):
            largeur = int.from_bytes(contenu[offset + 8:offset + 12], "big")
            hauteur = int.from_bytes(contenu[offset + 12:offset + 16], "big")
            if etiquette != b"IHDR" or taille != 13 or not (1 <= largeur <= 160 and 1 <= hauteur <= 160):
                break
        elif etiquette == b"IHDR":
            break
        if etiquette in (b"IHDR", b"PLTE", b"tRNS", b"IDAT", b"IEND"):
            resultat.extend(contenu[offset:fin])
        types.add(etiquette)
        if etiquette == b"IEND":
            if taille == 0 and {b"IHDR", b"IDAT"} <= types:
                return base64.b64encode(resultat).decode("ascii")
            break
        offset = fin
    raise ValueError("Photo invalide")


def texte(valeur, maximum):
    if not isinstance(valeur, str) or not 1 <= len(valeur.strip()) <= maximum or not valeur.isprintable():
        raise ValueError("Champ invalide")
    return valeur.strip()


def fiche_validee(valeurs):
    sku = valeurs.get("sku")
    if sku is not None and (not isinstance(sku, str) or not SKU.fullmatch(sku)):
        raise ValueError("Référence invalide")
    temperature, heures = valeurs.get("temperature"), valeurs.get("heures")
    if ((temperature is None) != (heures is None) or
            temperature is not None and (type(temperature) is not int or not 30 <= temperature <= 95
                                         or type(heures) is not int or not 1 <= heures <= 48)):
        raise ValueError("Conseil invalide")
    return {"nom": texte(valeurs.get("nom"), 64), "matiere": texte(valeurs.get("matiere"), 32),
            "sku": sku, "temperature": temperature, "heures": heures}


def fiches_validees(fiches, lire_photo):
    if not isinstance(fiches, list) or len(fiches) > FICHES_MAX:
        raise ValueError("Fiches invalides")
    valides = []
    for fiche in fiches:
        if (not isinstance(fiche, dict) or not isinstance(fiche.get("id"), str)
                or not re.fullmatch(r"[a-f0-9]{32}", fiche["id"])):
            raise ValueError("Fiche invalide")
        valides.append({"id": fiche["id"], **fiche_validee(fiche), **lire_photo(fiche)})
    if len({fiche["id"] for fiche in valides}) != len(valides):
        raise ValueError("Identifiants de fiches en double")
    return valides


def photo_historique(fiche):
    photo = fiche.get("photo")
    return {"photo": photo_png(photo) if photo is not None else None}


def fichier_photo(identifiant, empreinte):
    return "filament-" + identifiant + "-" + empreinte + ".png"


def photos_referencees(fiches):
    return {fichier_photo(f["id"], f["empreintePhoto"]) for f in fiches if f.get("empreintePhoto")}


def signature_photo(dossier, nom):
    try:
        info = os.stat(nom, dir_fd=dossier, follow_symlinks=False)
        return (info.st_dev, info.st_ino, info.st_size, info.st_mtime_ns, info.st_ctime_ns)
    except OSError:
        return None


def supprimer_photos(dossier, noms):
    for nom in noms:
        try:
            os.unlink(nom, dir_fd=dossier)
            os.fsync(dossier)
        except OSError:
            pass


class FichesFilament:
    def __init__(self, dossier, coffre=None):
        self.dossier = Path(dossier)
        self.verrou = Lock()
        self.memoire = None
        self.empreinte_memoire = None
        self.etat_photos = {}
        self.coffre = coffre

    def _lire(self, dossier):
        if self.memoire is None:
            contenu = lire_fichier_prive(dossier, FICHIER, TAILLE_FICHIER)
            self.memoire = fiches_validees(json.loads(contenu) if contenu is not None else [], photo_historique)
        return self.memoire

    @contextmanager
    def _ecriture_photos(self, dossier):
        nouvelles = set()
        try:
            yield nouvelles
        except (OSError, ValueError):
            if nouvelles:
                try:
                    relu, _ = self.coffre.lire()
                    document = {"v": 1, "fiches": []} if relu is None else json.loads(relu)
                    if document.get("v") == 1 and isinstance(document.get("fiches"), list):
                        supprimer_photos(dossier, nouvelles - photos_referencees(document["fiches"]))
                except (OSError, ValueError, TypeError, AttributeError, KeyError):
                    pass
            raise

    def _preparer_coffre(self, dossier, fiches, nouvelles):
        metadonnees = []
        for fiche in fiches:
            photo = fiche.get("photo")
            entree = {cle: valeur for cle, valeur in fiche.items() if cle != "photo"}
            empreinte = fiche.get("empreintePhoto")
            if photo is not None:
                octets = base64.b64decode(photo, validate=True)
                empreinte = hashlib.sha256(octets).hexdigest()
                nom = fichier_photo(fiche["id"], empreinte)
                try:
                    actuelle = lire_fichier_prive(dossier, nom, TAILLE_PHOTO)
                except (OSError, ValueError):
                    actuelle = b""
                if actuelle is None:
                    nouvelles.add(nom)
                if actuelle != octets:
                    remplacer_fichier_prive(dossier, nom, octets)
                if lire_fichier_prive(dossier, nom, TAILLE_PHOTO) != octets:
                    raise OSError("Relecture de la photo impossible")
            metadonnees.append({**entree, "empreintePhoto": empreinte})
        contenu = json.dumps({"v": 1, "fiches": metadonnees}, ensure_ascii=False, separators=(",", ":")).encode()
        return contenu, metadonnees

    def _lire_coffre(self, dossier):
        contenu, empreinte = self.coffre.lire()
        ancien = lire_fichier_prive(dossier, FICHIER, TAILLE_FICHIER)
        if ancien is not None:
            a_reprendre = fiches_validees(json.loads(ancien), photo_historique)
            with self._ecriture_photos(dossier) as nouvelles:
                reprise, _ = self._preparer_coffre(dossier, a_reprendre, nouvelles)
                if contenu is not None and json.loads(contenu) != json.loads(reprise):
                    raise OSError("Conflit avec les fiches historiques")
                self.coffre.ecrire(reprise, empreinte)
                contenu, empreinte = self.coffre.lire()
                if contenu != reprise or lire_fichier_prive(dossier, FICHIER, TAILLE_FICHIER) != ancien:
                    raise OSError("Relecture des fiches impossible")
                os.unlink(FICHIER, dir_fd=dossier)
                os.fsync(dossier)
        if contenu is None:
            return [], empreinte
        if (self.memoire is not None and self.empreinte_memoire == empreinte and
                all(signature_photo(dossier, nom) == etat for nom, etat in self.etat_photos.items())):
            return self.memoire[:], empreinte
        document = json.loads(contenu)
        if not isinstance(document, dict) or document.get("v") != 1:
            raise ValueError("Fiches invalides")

        signatures = {}

        def lire_photo(fiche):
            cle = fiche.get("empreintePhoto")
            photo = None
            if cle is not None:
                if not isinstance(cle, str) or not re.fullmatch(r"[a-f0-9]{64}", cle):
                    raise ValueError("Photo invalide")
                nom = fichier_photo(fiche["id"], cle)
                signatures[nom] = signature_photo(dossier, nom)
                try:
                    octets = lire_fichier_prive(dossier, nom, TAILLE_PHOTO)
                    if octets is not None and hashlib.sha256(octets).hexdigest() == cle:
                        photo = photo_png(base64.b64encode(octets).decode("ascii"))
                except (OSError, ValueError):
                    pass
            return {"photo": photo, "empreintePhoto": cle}

        self.memoire = fiches_validees(document.get("fiches"), lire_photo)
        self.empreinte_memoire = empreinte
        self.etat_photos = signatures
        return self.memoire[:], empreinte

    def lire(self):
        with self.verrou, ouvrir_dossier_prive(self.dossier) as dossier:
            if self.coffre is None:
                return self._lire(dossier)[:]
            fiches, _ = self._lire_coffre(dossier)
            return [{cle: valeur for cle, valeur in fiche.items() if cle != "empreintePhoto"} for fiche in fiches]

    def modifier(self, corps):
        if not isinstance(corps, dict):
            raise ValueError("Fiche invalide")
        action, identifiant = corps.get("action"), corps.get("id")
        if identifiant is not None and (not isinstance(identifiant, str) or not re.fullmatch(r"[a-f0-9]{32}", identifiant)):
            raise ValueError("Fiche invalide")
        with self.verrou, ouvrir_dossier_prive(self.dossier) as dossier:
            fiches, empreinte = (self._lire(dossier)[:], None) if self.coffre is None else self._lire_coffre(dossier)
            anciennes_photos = photos_referencees(fiches)
            existante = next((f for f in fiches if f["id"] == identifiant), None)
            if identifiant is not None and existante is None:
                raise ValueError("Fiche introuvable")
            if action == "supprimer" and set(corps) == {"action", "id"} and existante:
                fiches.remove(existante)
            elif action == "enregistrer" and set(corps) <= {"action", "id", "nom", "matiere", "sku",
                                                             "temperature", "heures", "photo"}:
                valeurs = fiche_validee(corps)
                photo = existante.get("photo") if existante else None
                reference = existante.get("empreintePhoto") if existante else None
                if "photo" in corps:
                    photo = photo_png(corps["photo"]) if corps["photo"] is not None else None
                    reference = None
                if existante:
                    index = fiches.index(existante)
                else:
                    if len(fiches) >= FICHES_MAX:
                        raise ValueError("Catalogue local plein")
                    identifiant = secrets.token_hex(16)
                    index = len(fiches)
                fiches[index:index + bool(existante)] = [{"id": identifiant, **valeurs, "photo": photo}]
                if self.coffre is not None:
                    fiches[index]["empreintePhoto"] = reference
            else:
                raise ValueError("Action invalide")
            if self.coffre is None:
                contenu = json.dumps(fiches, ensure_ascii=False, separators=(",", ":")).encode()
                remplacer_fichier_prive(dossier, FICHIER, contenu)
                self.memoire = fiches
            else:
                with self._ecriture_photos(dossier) as nouvelles:
                    contenu, metadonnees = self._preparer_coffre(dossier, fiches, nouvelles)
                    self.coffre.ecrire(contenu, empreinte)
                self.memoire = None
                supprimer_photos(dossier, anciennes_photos - photos_referencees(metadonnees))
            return identifiant
