"""File locale des fichiers Cloud, isolée par compte et imprimante."""

import json
import re
import secrets
from threading import Lock

from atelier.dossiers import lire_fichier_prive, ouvrir_dossier_prive, remplacer_fichier_prive
from fichiers_cloud import entier, nom_sur

FICHIER = "file-attente.json"
OCTETS_MAX = 512 * 1024
CIBLES_MAX = 32
ENTREES_MAX = 30
ACTIONS_FILE_ATTENTE = ("ajouter", "retirer", "monter", "descendre")
_ACTIONS_ECRITURE = (*ACTIONS_FILE_ATTENTE, "reserver", "liberer")


def _reference(valeur, taille=32):
    return isinstance(valeur, str) and len(valeur) == taille and re.fullmatch(r"[a-f0-9]+", valeur)


def _fichier_valide(fichier, page):
    if not isinstance(fichier, (tuple, list)) or len(fichier) != 4 or type(page) is not int or not 1 <= page <= 1000:
        return False
    identifiant, gcode, dossier, nom = fichier
    nom_fichier = nom_sur(nom, 256)
    return (type(identifiant) is int and entier(identifiant, 2**53 - 1) not in (0, None)
            and type(gcode) is int and entier(gcode, 2**53 - 1) not in (0, None)
            and type(dossier) is int and entier(dossier, 2**31 - 1) is not None
            and nom_fichier is not None and nom_fichier == nom and nom_fichier.lower().endswith(".gcode"))


def _lire(dossier):
    brut = lire_fichier_prive(dossier, FICHIER, OCTETS_MAX)
    if brut is None:
        return {}
    contenu = json.loads(brut)
    if (type(contenu) is not dict or set(contenu) != {"version", "files"} or type(contenu["version"]) is not int
            or contenu["version"] != 1 or type(contenu["files"]) is not dict or len(contenu["files"]) > CIBLES_MAX):
        raise ValueError("File d’attente invalide")
    for cle, file in contenu["files"].items():
        if (not _reference(cle, 64) or type(file) is not dict or set(file) != {"revision", "entrees"}
                or not _reference(file["revision"]) or type(file["entrees"]) is not list
                or not 1 <= len(file["entrees"]) <= ENTREES_MAX):
            raise ValueError("File d’attente invalide")
        for entree in file["entrees"]:
            champs = {"reference", "fichier", "page"}
            if (type(entree) is not dict or set(entree) - {"a_verifier"} != champs
                    or ("a_verifier" in entree and entree["a_verifier"] is not True)
                    or not _reference(entree["reference"]) or not _fichier_valide(entree["fichier"], entree["page"])):
                raise ValueError("Entrée de file invalide")
        if (len({e["reference"] for e in file["entrees"]}) != len(file["entrees"])
                or len({e["fichier"][0] for e in file["entrees"]}) != len(file["entrees"])):
            raise ValueError("Entrées de file en double")
    return contenu["files"]


class FileAttente:
    def __init__(self, dossier):
        self.dossier = dossier
        self.verrou = Lock()

    def lire(self, cle):
        if not _reference(cle, 64):
            raise ValueError("Imprimante indisponible")
        with self.verrou, ouvrir_dossier_prive(self.dossier) as dossier:
            return _lire(dossier).get(cle, {"revision": None, "entrees": []})

    def modifier(self, cle, action, reference=None, *, fichier=None, page=None, revision=None):
        if not _reference(cle, 64) or action not in _ACTIONS_ECRITURE:
            raise ValueError("Modification invalide")
        with self.verrou, ouvrir_dossier_prive(self.dossier) as dossier:
            files = _lire(dossier)
            file = files.get(cle, {"revision": None, "entrees": []})
            entrees = file["entrees"]
            if action == "ajouter":
                if not _fichier_valide(fichier, page):
                    raise ValueError("Fichier indisponible")
                fichier = list(fichier)
                precedent = next((e for e in entrees if e["fichier"][0] == fichier[0]), None)
                if precedent:
                    if precedent["fichier"] != fichier:
                        raise ValueError("Fichier de la file modifié")
                    return file
                if len(entrees) >= ENTREES_MAX or cle not in files and len(files) >= CIBLES_MAX:
                    raise ValueError("File d’attente pleine")
                entrees.append({"reference": secrets.token_hex(16), "fichier": fichier, "page": page})
            else:
                indice = next((i for i, e in enumerate(entrees) if e["reference"] == reference), None)
                if indice is None:
                    raise ValueError("Entrée de file indisponible")
                if action == "retirer":
                    entrees.pop(indice)
                elif action == "reserver":
                    if indice != 0 or entrees[indice].get("a_verifier") or file["revision"] != revision:
                        raise ValueError("Prochaine impression modifiée")
                    entrees[indice]["a_verifier"] = True
                elif action == "liberer":
                    entrees[indice].pop("a_verifier", None)
                else:
                    voisin = indice + (1 if action == "descendre" else -1)
                    if not 0 <= voisin < len(entrees):
                        return file
                    entrees[indice], entrees[voisin] = entrees[voisin], entrees[indice]
            file["revision"] = secrets.token_hex(16) if entrees else None
            if entrees:
                files[cle] = file
            else:
                files.pop(cle)
            contenu = json.dumps({"version": 1, "files": files}, ensure_ascii=False, separators=(",", ":")).encode()
            if len(contenu) > OCTETS_MAX:
                raise ValueError("File d’attente pleine")
            remplacer_fichier_prive(dossier, FICHIER, contenu)
            return file
