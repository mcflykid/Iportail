# SPDX-License-Identifier: GPL-3.0-or-later
"""Projection des champs Cloud documentés dans l’Atelier Anycubic historique."""
import re
from collections import Counter
from datetime import datetime, timezone

from releves import borne, chiffre

TAILLE_PAGE = 20
_ETATS = {0: "preparation", 1: "en_cours", 2: "terminee", 3: "arretee"}
_MAX_TIMESTAMP = 253402300799
_MAX_MINUTES = 600_000_000
CHAMPS_FICHE = ("task_name", "gcode_name", "model", "print_status", "start_time", "create_time", "end_time",
                "print_time", "reason_id", "reason", "total_filament_used", "material", "material_unit")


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


def identifiant_tache(valeur):
    if isinstance(valeur, str) and re.fullmatch(r"[1-9][0-9]{0,15}", valeur):
        valeur = int(valeur)
    return valeur if type(valeur) is int and 0 < valeur < 2**53 else None


def tache_historique(ligne):
    return next((identifiant for cle in ("task_id", "taskid", "id")
                 if (identifiant := identifiant_tache(ligne.get(cle)))), None)


def detail_correspond(detail, imprimante, tache, projet):
    if not isinstance(detail, dict) or not detail:
        return False
    if detail.get("printer_id") not in (None, "") and identifiant_tache(detail["printer_id"]) != imprimante:
        return False
    if any(detail.get(cle) not in (None, "") and identifiant_tache(detail[cle]) != tache
           for cle in ("task_id", "taskid")):
        return False
    return (detail.get("id") in (None, "") or identifiant_tache(detail["id"]) in {tache, projet} - {None})


def dates_et_duree(ligne):
    etat = chiffre(ligne.get("print_status"))
    depart = nombre(ligne.get("start_time"), _MAX_TIMESTAMP) or nombre(ligne.get("create_time"), _MAX_TIMESTAMP)
    fin = nombre(ligne.get("end_time"), _MAX_TIMESTAMP) if etat in (2, 3) else None
    if fin and depart and fin >= depart:
        return depart, fin, (fin - depart) / 60, "intervalle"
    minutes = nombre(ligne.get("print_time"), _MAX_MINUTES)
    return depart, None, minutes, "rapport" if minutes is not None else None


def date_iso(secondes):
    return datetime.fromtimestamp(secondes, timezone.utc).isoformat(timespec="seconds") if secondes else None


def nom_historique(ligne):
    return next((v.strip()[:300] for cle in ("task_name", "gcode_name", "model")
                 if isinstance(v := ligne.get(cle), str) and any(c.isalnum() for c in v)), None)


def resume_historique(ligne):
    depart, _, minutes, _ = dates_et_duree(ligne)
    return {
        "nom": nom_historique(ligne) or "Impression sans nom",
        "etat": _ETATS.get(chiffre(ligne.get("print_status"))),
        "depart": date_iso(depart), "minutes": minutes,
    }


def _grammes(donnees):
    grammes = nombre(donnees.get("total_filament_used"), 1_000_000)
    if grammes is not None:
        return grammes
    quantite, unite = donnees.get("material"), donnees.get("material_unit")
    if isinstance(quantite, str):
        explicite = re.fullmatch(r"([0-9]{1,14}(?:[.,][0-9]{1,6})?)\s*(g|kg)", quantite.strip(), re.I)
        if explicite:
            quantite, unite = explicite.groups()
    if not isinstance(unite, str):
        return None
    facteur = {"g": 1, "kg": 1000}.get(unite.strip().casefold())
    if facteur is None:
        return None
    masse = nombre(quantite, 1_000_000 / facteur)
    return masse * facteur if masse is not None else None


def detail_historique(ligne, detail):
    base = resume_historique(ligne)
    if nom := nom_historique(ligne) or nom_historique(detail):
        base["nom"] = nom
    _, fin, minutes, origine = dates_et_duree(ligne)
    compteur = nombre(detail.get("print_time"), _MAX_MINUTES)
    if minutes is None and compteur is not None:
        origine, minutes = "rapport", compteur
    grammes = _grammes(detail)
    estimation = nombre(detail.get("estimated_time_s"), _MAX_MINUTES * 60)
    erreur = next((code for donnees in (detail, ligne) for champ in ("reason_id", "reason")
                   if (code := chiffre(donnees.get(champ))) and 1 <= code <= 99999), None)
    return {**base, "minutes": minutes, "origine_duree": origine, "fin": date_iso(fin),
            "estimation_minutes": estimation / 60 if estimation is not None else None,
            "grammes": grammes if grammes is not None else _grammes(ligne), "code_erreur": erreur}


def historique(lignes, imprimante, referencer=None):
    if not isinstance(lignes, list) or len(lignes) > TAILLE_PAGE:
        raise ValueError("Format de l’historique inconnu")
    selections = [ligne for ligne in lignes if isinstance(ligne, dict) and chiffre(ligne.get("printer_id")) == imprimante]
    identites = Counter(tache_historique(ligne) for ligne in selections)
    items = []
    for ligne in selections:
        item = resume_historique(ligne)
        tache = tache_historique(ligne)
        if referencer and tache and identites[tache] == 1:
            item["reference"] = referencer(tache, ligne)
        items.append(item)
    return {"impressions": items, "suite": len(lignes) == TAILLE_PAGE}
