# SPDX-License-Identifier: GPL-3.0-or-later
"""Lecture des ventilateurs du châssis et de la vitesse de l'impression."""
import json


def reglages_projet(projet):
    donnees = projet.get("settings")
    if isinstance(donnees, str) and len(donnees) <= 64 * 1024:
        try:
            donnees = json.loads(donnees)
        except (ValueError, RecursionError):
            donnees = None
    if not isinstance(donnees, dict):
        return projet
    internes = donnees.get("settings")
    return {**projet, **(internes if isinstance(internes, dict) else {}), **donnees}


def libelles_modes(donnees):
    """Le fabricant peut associer des codes différents selon la machine."""
    titres = {"quiet": "Silencieux", "standard": "Standard",
              "normal": "Standard", "sport": "Sport"}
    resultat = {}
    if isinstance(donnees, list):
        for mode in donnees[:16]:
            if not isinstance(mode, dict):
                continue
            valeur = mode.get("print_speed_mode")
            titre = mode.get("title")
            if type(valeur) not in (int, str) or not isinstance(titre, str):
                continue
            code = str(valeur)
            if len(code) > 2 or not code.isascii() or not code.isdecimal():
                continue
            libelle = titres.get(titre.strip().casefold())
            if libelle:
                resultat[int(code)] = libelle
    return resultat
