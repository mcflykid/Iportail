# SPDX-License-Identifier: GPL-3.0-or-later
"""Capture bornée de la forme des rapports d’une imprimante : noms et types des champs, jamais leurs valeurs.

Elle sert à qualifier un nouveau micrologiciel sans laisser fuiter de mesure, de nom ni d’identifiant.
L’idée vient de l’ancienne application privée de l’Atelier (même auteur, GPL-3.0-or-later), elle-même
inspirée de `printer_capture.py` de hass-anycubic_cloud_v3 (GPL-3.0). Cette version est réécrite : aucune
valeur n’est gardée, seulement les étiquettes de protocole (type, action, état) qui ont une forme sûre.
"""

import re
import time
from collections import deque
from copy import deepcopy
from threading import Lock

DUREE_CAPTURE_S = 300
DUREE_EXPORT_S = 1800
MAX_CHAMPS = 150
MAX_PROFONDEUR = 8
MAX_ELEMENTS_LISTE = 8
ECHANTILLONS = {"mqtt": 80, "cloud": 20}

_CLE = re.compile(r"[A-Za-z][A-Za-z0-9_]{0,39}", re.ASCII)
# Une clé qui ressemble à un numéro de série ou à un identifiant est une valeur, pas un nom de champ.
_IDENTIFIANT = re.compile(r"\d{4,}|[0-9A-Fa-f]{12,}", re.ASCII)
_RESSEMBLE_SERIE = re.compile(r"(?=.*\d)[A-Za-z0-9]{12,}", re.ASCII)
_ETIQUETTE = re.compile(r"[A-Za-z][A-Za-z0-9_]{0,31}", re.ASCII)
_TYPES = {dict: "objet", list: "liste", str: "texte", bool: "booléen", int: "entier", float: "décimal",
          type(None): "vide"}


def cle_sure(cle):
    """Indique si une clé peut figurer dans la capture ; une clé qui porte un identifiant est masquée."""
    return (isinstance(cle, str) and bool(_CLE.fullmatch(cle)) and not _IDENTIFIANT.search(cle)
            and not _RESSEMBLE_SERIE.fullmatch(cle))


def etiquette(valeur):
    """Garde une étiquette de protocole courte ; toute autre valeur est écartée."""
    return valeur if isinstance(valeur, str) and _ETIQUETTE.fullmatch(valeur) and cle_sure(valeur) else None


def forme_champs(charge):
    """Renvoie les chemins des champs et leurs types ; les éléments d’une liste partagent le chemin « [] »."""
    champs, longueurs = {}, {}
    bilan = {"cles_masquees": 0, "tronque": False}

    def visiter(valeur, chemin, profondeur):
        if profondeur > MAX_PROFONDEUR:
            bilan["tronque"] = True
            return
        if chemin:
            if chemin not in champs and len(champs) >= MAX_CHAMPS:
                bilan["tronque"] = True
                return
            champs.setdefault(chemin, set()).add(_TYPES.get(type(valeur), "autre"))
        if isinstance(valeur, dict):
            for cle, element in valeur.items():
                if cle_sure(cle):
                    visiter(element, f"{chemin}.{cle}" if chemin else cle, profondeur + 1)
                else:
                    bilan["cles_masquees"] += 1
        elif isinstance(valeur, list):
            # La longueur d’une liste (nombre d’emplacements, de boîtiers) aide à prouver un format.
            longueurs[chemin] = max(longueurs.get(chemin, 0), min(len(valeur), 999))
            if len(valeur) > MAX_ELEMENTS_LISTE:
                bilan["tronque"] = True
            for element in valeur[:MAX_ELEMENTS_LISTE]:
                visiter(element, f"{chemin}[]", profondeur + 1)

    visiter(charge, "", 0)
    lignes = {chemin: {"type": "|".join(sorted(types)),
                       **({"longueur": longueurs[chemin]} if chemin in longueurs else {})}
              for chemin, types in champs.items()}
    return {"champs": lignes, **bilan}


class CaptureRapports:
    """Capture d’une seule imprimante à la fois, partagée par le fil MQTT et les requêtes web."""

    def __init__(self, horloge=time.monotonic):
        self._horloge = horloge
        self._verrou = Lock()
        self._imprimante = None
        self._debut = 0.0
        self._comptes = dict.fromkeys(ECHANTILLONS, 0)
        self._echantillons = {source: deque(maxlen=taille) for source, taille in ECHANTILLONS.items()}

    def demarrer(self, imprimante):
        """Lance cinq minutes de capture pour cette imprimante et efface la précédente."""
        with self._verrou:
            self._imprimante = str(imprimante)
            self._debut = self._horloge()
            self._comptes = dict.fromkeys(ECHANTILLONS, 0)
            for echantillons in self._echantillons.values():
                echantillons.clear()

    def en_cours(self, imprimante):
        with self._verrou:
            return self._en_cours(imprimante)

    def _en_cours(self, imprimante):
        return (self._imprimante is not None and self._imprimante == str(imprimante)
                and self._horloge() - self._debut < DUREE_CAPTURE_S)

    def enregistrer(self, imprimante, source, nature, charge):
        """Ajoute un échantillon expurgé ; ignore les autres imprimantes et tout ce qui suit la fenêtre."""
        if imprimante is None or source not in ECHANTILLONS or not self.en_cours(imprimante):
            return
        # L’analyse se fait hors verrou : le fil MQTT ne bloque pas une requête web.
        forme = forme_champs(charge)
        etiquettes = {}
        if isinstance(charge, dict):
            etiquettes = {nom: valeur for nom in ("type", "action", "state")
                          if (valeur := etiquette(charge.get(nom))) is not None}
        with self._verrou:
            ecoule = self._horloge() - self._debut
            if not self._en_cours(imprimante):
                return
            self._comptes[source] += 1
            echantillons = self._echantillons[source]
            dernier = echantillons[-1] if echantillons else None
            if (dernier and dernier["nature"] == nature and dernier["etiquettes"] == etiquettes
                    and dernier["champs"] == forme["champs"]):
                dernier["repetitions"] += 1
                return
            echantillons.append({"secondes": round(ecoule, 1), "nature": nature, "etiquettes": etiquettes,
                                 "repetitions": 1, **forme})

    def exporter(self, imprimante):
        """Renvoie la capture de cette imprimante pendant trente minutes, sinon None."""
        with self._verrou:
            ecoule = self._horloge() - self._debut
            if self._imprimante is None or self._imprimante != str(imprimante) or ecoule >= DUREE_EXPORT_S:
                return None
            return {"version": 1, "en_cours": ecoule < DUREE_CAPTURE_S, "fenetre_s": DUREE_CAPTURE_S,
                    "ecoule_s": round(min(ecoule, DUREE_CAPTURE_S)), "recus": dict(self._comptes),
                    "echantillons": {source: deepcopy(list(lignes)) for source, lignes in self._echantillons.items()}}
