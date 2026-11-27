"""Plaque montée sur une imprimante : fiche locale, jamais envoyée à la machine."""

import datetime
import json
import re

from notifications.notification_delivery import private_json

# Plaques proposées dans l’atelier ; « other » couvre les plaques que la liste ne nomme pas.
TYPES = ("textured-pei", "smooth-pei", "other")


def _valid(data):
    """Renvoie la fiche nettoyée (type de plaque, pose) ou lève ValueError."""
    if not isinstance(data, dict):
        raise ValueError("Plaque invalide.")
    kind, installed = data.get("type"), data.get("installed")
    if kind not in TYPES:
        raise ValueError("Type de plaque invalide.")
    # « origin » : plaque d’origine, posée depuis la mise en service, sans date connue.
    if installed != "origin":
        try:
            if not re.fullmatch(r"\d{4}-\d{2}-\d{2}", installed):
                raise ValueError
            datetime.date.fromisoformat(installed)
        except (TypeError, ValueError):
            raise ValueError("Date de pose invalide.") from None
    return {"type": kind, "installed": installed}


def read_plate(path):
    """Renvoie la plaque enregistrée, ou None si elle est absente ou illisible."""
    try:
        return _valid(json.loads(path.read_text(encoding="utf-8")))
    except (OSError, ValueError):
        return None


def update_plate(path, data):
    """Valide puis remplace la plaque enregistrée ; renvoie la fiche écrite."""
    plate = _valid(data)
    private_json(path, plate)
    return plate
