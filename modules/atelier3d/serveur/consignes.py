# SPDX-License-Identifier: GPL-3.0-or-later
"""Consignes de chauffe, de ventilation, d’éclairage et de vitesse bornées, au repos et pendant une impression."""

import json

from ventilation import libelles_modes, reglages_projet

CHAUFFE = {"buse": "target_nozzle_temp", "plateau": "target_hotbed_temp"}
# Échelle 0–100 du client Slicer pour les trois ventilateurs de la Kobra S1.
VENTILATION = {"piece": "fan_speed_pct", "auxiliaire": "aux_fan_speed_pct", "caisson": "box_fan_level"}
# Éclairage de l’enceinte : 0 éteint, 1 allumé.
ECLAIRAGE = {"lumiere": "light_status"}
# Canal 2 : le seul canal d’éclairage qualifié sur la Kobra S1 (l’ancien atelier n’en visait pas d’autre).
CANAL_ECLAIRAGE = 2
# Mode de vitesse : seulement pendant une impression, parmi les modes annoncés par le projet en cours.
VITESSE = {"mode": "print_speed_mode"}
CIBLES = {**CHAUFFE, **VENTILATION, **ECLAIRAGE, **VITESSE}
ACTION_FAMILLE = {"chauffe": "chauffer", "ventilation": "ventiler", "eclairage": "eclairer", "vitesse": "regler-vitesse"}
# Champs dont la limite est une liste de codes admis, et non une paire de bornes.
CHOIX = frozenset(VITESSE.values())
CHAMPS = frozenset(CIBLES.values())
CAPS = {"target_nozzle_temp": 320, "target_hotbed_temp": 120,
        "fan_speed_pct": 100, "aux_fan_speed_pct": 100, "box_fan_level": 100, "light_status": 1, "print_speed_mode": 99}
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
    return ("chauffe" if cible in CHAUFFE else "ventilation" if cible in VENTILATION
            else "eclairage" if cible in ECLAIRAGE else "vitesse" if cible in VITESSE else None)


def limites_vitesse(projet):
    """Codes des modes Silencieux, Standard et Sport annoncés par le projet en cours ; rien sinon."""
    reglages = reglages_projet(objet(projet))
    codes = sorted(libelles_modes(reglages.get("available_print_speed_modes")))
    return {"print_speed_mode": codes} if codes else {}


def _codes(valeur, maximum):
    if (isinstance(valeur, list) and 0 < len(valeur) <= 16 and all(type(code) is int for code in valeur)
            and len(set(valeur)) == len(valeur) and all(0 <= code <= maximum for code in valeur)):
        return valeur
    return None


def limites_eclairage():
    """Allumer ou éteindre, au repos comme en impression : toutes les machines retenues sont des Kobra S1."""
    return {"light_status": [0, 1]}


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
    if champ in CHOIX:
        codes = _codes(limites.get(champ), CAPS[champ])
        if codes is None:
            return "inconnu"
        return "valide" if valeur in codes else "rejet"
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
    if not identifiant(imprimante) or famille(cible) not in ("chauffe", "ventilation") or entier(valeur) is None:
        raise ValueError("Consigne de repos invalide")
    champ = CIBLES[cible]
    if famille(cible) == "ventilation":
        return {"order_id": "1221", "printer_id": imprimante, "data": {champ: valeur}}
    donnees = {"type": 0 if cible == "buse" else 1,
               "target_nozzle_temp": 0, "target_hotbed_temp": 0, champ: valeur}
    return {"order_id": "1216", "printer_id": imprimante, "data": donnees}


def enveloppe_impression(imprimante, tache, cible, valeur):
    """Un seul réglage de projet, comme l'atelier constructeur."""
    if (not identifiant(imprimante) or not identifiant(tache) or famille(cible) not in ("chauffe", "ventilation", "vitesse")
            or entier(valeur) is None):
        raise ValueError("Consigne d’impression invalide")
    return {"order_id": 6, "printer_id": imprimante, "project_id": tache,
            "data": {"settings": {CIBLES[cible]: valeur}}}


def enveloppe_eclairage(imprimante, valeur):
    """Ordre 1233 de l’atelier constructeur, sans projet associé, sur le canal qualifié uniquement."""
    if not identifiant(imprimante) or entier(valeur) not in (0, 1):
        raise ValueError("Consigne d’éclairage invalide")
    return {"order_id": 1233, "printer_id": imprimante, "project_id": 0,
            "data": {"type": CANAL_ECLAIRAGE, "status": valeur, "brightness": 100 if valeur else 0}}
