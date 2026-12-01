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
