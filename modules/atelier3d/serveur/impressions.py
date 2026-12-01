# SPDX-License-Identifier: GPL-3.0-or-later
"""Projection des champs Cloud documentés dans l’Atelier Anycubic historique."""
import re
from datetime import datetime, timezone

from releves import borne, chiffre

TAILLE_PAGE = 20


def nombre(valeur, maximum):
    if isinstance(valeur, str) and re.fullmatch(r"[0-9]{1,14}(?:[.,][0-9]{1,6})?", valeur.strip()):
        valeur = float(valeur.strip().replace(",", "."))
    return borne(valeur, 0, maximum)


def compteurs(base):
    temps = base.get("print_totaltime")
    format_heure = re.fullmatch(r"(\d{1,7})hour(\d{1,4})min", temps.strip()) if isinstance(temps, str) else None
    minutes = (int(format_heure[1]) * 60 + int(format_heure[2])) if format_heure else nombre(temps, 600_000_000)
    poids = base.get("material_used")
    if isinstance(poids, str):
        format_poids = re.fullmatch(r"(\d{1,14}(?:[.,]\d{1,6})?)\s*(kg|g)?", poids.strip(), re.I)
        if format_poids:
            poids = float(format_poids[1].replace(",", ".")) / (1000 if (format_poids[2] or "").lower() == "g" else 1)
    return {
        "impressions_total": borne(chiffre(base.get("print_count")), 0, 1_000_000_000),
        "impressions_minutes": minutes,
        "filament_kg": nombre(poids, 1_000_000),
    }


def historique(lignes, imprimante):
    if not isinstance(lignes, list) or len(lignes) > TAILLE_PAGE:
        raise ValueError("Format de l’historique inconnu")
    items = []
    for ligne in lignes:
        if not isinstance(ligne, dict) or chiffre(ligne.get("printer_id")) != imprimante:
            continue
        nom = next((v.strip()[:300] for cle in ("task_name", "gcode_name", "model")
                    if isinstance(v := ligne.get(cle), str) and v.strip()), "Impression")
        etat = chiffre(ligne.get("print_status"))
        depart = nombre(ligne.get("start_time"), 253402300799) or nombre(ligne.get("create_time"), 253402300799)
        fin = nombre(ligne.get("end_time"), 253402300799)
        intervalle = etat in (2, 3) and depart and fin is not None and fin >= depart
        duree = (fin - depart) / 60 if intervalle else nombre(ligne.get("print_time"), 600_000_000)
        items.append({
            "nom": nom,
            "etat": {0: "preparation", 1: "en_cours", 2: "terminee", 3: "arretee"}.get(etat),
            "depart": datetime.fromtimestamp(depart, timezone.utc).isoformat(timespec="seconds") if depart else None,
            "minutes": duree,
        })
    return {"impressions": items, "suite": len(lignes) == TAILLE_PAGE}
