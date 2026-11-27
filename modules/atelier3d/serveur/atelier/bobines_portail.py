# SPDX-License-Identifier: GPL-3.0-or-later
"""Champs ACE du moteur destinés au résumé privé du portail."""
import re


def entier(v, maxi):
    return v if type(v) is int and 0 <= v <= maxi else None


def court(v, maxi):
    return v if isinstance(v, str) and re.fullmatch(r"[A-Za-z0-9+. _/-]{1,%d}" % maxi, v) else None


def bobine(s):
    couleur = s.get("color")
    rgb = (isinstance(couleur, list) and len(couleur) == 3
           and all(entier(n, 255) is not None for n in couleur))
    pourcent = s.get("remaining_percent")
    return {
        "slot": entier(s.get("local_slot", s.get("slot")), 32),
        "display_slot": entier(s.get("display_slot"), 32),
        "spool_loaded": s.get("spool_loaded") if type(s.get("spool_loaded")) is bool else None,
        "material_type": court(s.get("material_type"), 40),
        "color": "#%02X%02X%02X" % tuple(couleur) if rgb else None,
        "filament_sku": court(s.get("filament_sku"), 32),
        "remaining_percent": pourcent if type(pourcent) in (int, float) and 0 <= pourcent <= 100 else None,
    }


def ajouter_bobines(lecture, instantane):
    if lecture["printer"] is None:
        return lecture
    boites = []
    for mesures, boite in zip(lecture["printer"]["boxes"], instantane["printer"].get("boxes") or []):
        boites.append({**mesures, "box_id": entier(boite.get("box_id"), 32),
                       "model": court(boite.get("model"), 32),
                       "loaded_slot": entier(boite.get("loaded_slot"), 32),
                       "spools": [bobine(s) for s in (boite.get("spools") or [])[:4] if isinstance(s, dict)]})
    return {**lecture, "printer": {**lecture["printer"], "boxes": boites}}
