# SPDX-License-Identifier: GPL-3.0-or-later
"""Consignes de chauffe et de ventilation bornées, au repos et pendant une impression."""

import json

from ventilation import reglages_projet

CHAUFFE = {"buse": "target_nozzle_temp", "plateau": "target_hotbed_temp"}
# Échelle 0–100 du client Slicer pour les trois ventilateurs de la Kobra S1.
VENTILATION = {"piece": "fan_speed_pct", "auxiliaire": "aux_fan_speed_pct", "caisson": "box_fan_level"}
CIBLES = {**CHAUFFE, **VENTILATION}
ACTION_FAMILLE = {"chauffe": "chauffer", "ventilation": "ventiler"}
CHAMPS = frozenset(CIBLES.values())
CAPS = {"target_nozzle_temp": 320, "target_hotbed_temp": 120,
        "fan_speed_pct": 100, "aux_fan_speed_pct": 100, "box_fan_level": 100}
# Bornes de ventilateurs que l’atelier constructeur lit à la racine de la tâche en cours.
BORNES_PROJET = {"fan_speed_pct": "fan_limit", "aux_fan_speed_pct": "aux_fan_limit", "box_fan_level": "box_fan_limit"}
SOURCES_REPOS = {"buse": "nozzle_temp_limit", "plateau": "hotbed_temp_limit"}


def entier(valeur):
    return valeur if type(valeur) is int else None


def _paire(valeur, maximum):
    if (isinstance(valeur, list) and len(valeur) == 2
            and all(type(borne) is int for borne in valeur)
            and 0 <= valeur[0] <= valeur[1] <= maximum):
        return valeur
    return None


def famille(cible):
    return "chauffe" if cible in CHAUFFE else "ventilation" if cible in VENTILATION else None


def limites_ventilation(projet, declares):
    """Bornes des seuls ventilateurs relevés par la machine.

    Au repos (projet None), l’échelle 0–100 s’applique. En impression, une paire annoncée
    par le projet la resserre ; une paire invalide est ignorée et n’élargit jamais l’échelle.
    """
    projet = reglages_projet(objet(projet)) if projet is not None else None
    resultat = {}
    for champ in VENTILATION.values():
        if champ not in declares:
            continue
        paire = _paire(projet.get(BORNES_PROJET[champ]), 100) if projet is not None else None
        resultat[champ] = list(paire) if paire else [0, 100]
    return resultat


def limites_repos(details):
    """Limites de préchauffage annoncées par la machine, sans valeur par défaut."""
    brut = objet(details).get("free_temp_limit")
    if isinstance(brut, str) and len(brut) <= 2048:
        try:
            brut = json.loads(brut)
        except (ValueError, RecursionError):
            return {}
    if not isinstance(brut, dict):
        return {}
    return {champ: paire for cible, champ in CHAUFFE.items()
            if (paire := _paire(brut.get(SOURCES_REPOS[cible]), CAPS[champ]))}


def limites_impression(projet):
    """Limites constructeur du projet en cours, après fusion des réglages Cloud."""
    reglages = reglages_projet(objet(projet))
    resultat = {}
    for cible, champ in CHAUFFE.items():
        suffixe = "nozzle" if cible == "buse" else "hotbed"
        paire = _paire([entier(reglages.get("temp_min_" + suffixe)),
                        entier(reglages.get("temp_max_" + suffixe))], CAPS[champ])
        if paire:
            resultat[champ] = paire
    return resultat


def _chiffre(valeur):
    if isinstance(valeur, str) and valeur.isascii() and valeur.isdecimal() and len(valeur) <= 9:
        return int(valeur)
    return valeur if type(valeur) is int else None


def mode_detail(details):
    """Mode confirmé par le détail Cloud lu au prévol : ("repos", None), ("impression", tâche) ou None.

    Mêmes règles que les relevés : en ligne (device_status 1), puis is_printing 1 (repos) ou 2
    (impression, avec l’identifiant du projet en cours). Toute autre forme reste indéterminée.
    """
    details = objet(details)
    if _chiffre(details.get("device_status")) != 1:
        return None
    imprime = _chiffre(details.get("is_printing"))
    if imprime == 1:
        return ("repos", None)
    projet = objet(details.get("project"))
    tache = _chiffre(projet.get("id", projet.get("taskid")))
    if imprime == 2 and identifiant(tache):
        return ("impression", tache)
    return None


def analyser(cible, valeur, limites):
    """Distingue une consigne valide, une limite inconnue et une valeur rejetée.

    Zéro reste une consigne ordinaire : elle n'est admise que si la borne basse
    annoncée le permet. Aucune valeur n'est fabriquée quand la limite manque.
    """
    champ = CIBLES.get(cible)
    if champ is None or entier(valeur) is None or not isinstance(limites, dict):
        return "rejet"
    paire = _paire(limites.get(champ), CAPS[champ])
    if paire is None:
        return "inconnu"
    return "valide" if paire[0] <= valeur <= paire[1] else "rejet"


def objet(valeur):
    return valeur if isinstance(valeur, dict) else {}


def identifiant(valeur):
    return type(valeur) is int and 1 <= valeur < 2**53


def enveloppe_repos(imprimante, cible, valeur):
    """Forme native au repos : ordre texte et aucun projet associé (1216 chauffe, 1221 ventilateur)."""
    if not identifiant(imprimante) or cible not in CIBLES or entier(valeur) is None:
        raise ValueError("Consigne de repos invalide")
    champ = CIBLES[cible]
    if famille(cible) == "ventilation":
        return {"order_id": "1221", "printer_id": imprimante, "data": {champ: valeur}}
    donnees = {"type": 0 if cible == "buse" else 1,
               "target_nozzle_temp": 0, "target_hotbed_temp": 0, champ: valeur}
    return {"order_id": "1216", "printer_id": imprimante, "data": donnees}


def enveloppe_impression(imprimante, tache, cible, valeur):
    """Un seul réglage de projet, comme l'atelier constructeur."""
    if (not identifiant(imprimante) or not identifiant(tache) or cible not in CIBLES
            or entier(valeur) is None):
        raise ValueError("Consigne d’impression invalide")
    return {"order_id": 6, "printer_id": imprimante, "project_id": tache,
            "data": {"settings": {CIBLES[cible]: valeur}}}
