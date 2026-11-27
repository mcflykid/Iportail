"""Buse montée sur une imprimante : fiche locale, jamais envoyée à la machine."""

import datetime
import json
import math
import re

from notifications.notification_delivery import private_json

# Matériaux proposés dans l’atelier ; « other » couvre les buses que la liste ne nomme pas.
MATERIALS = ("brass", "hardened-steel", "other")


def _valid(data):
    """Renvoie la fiche nettoyée (matériau, diamètre en mm, pose) ou lève ValueError."""
    if not isinstance(data, dict):
        raise ValueError("Buse invalide.")
    material, diameter, installed = (data.get(key) for key in ("material", "diameter", "installed"))
    if material not in MATERIALS:
        raise ValueError("Matériau de buse invalide.")
    if (
        type(diameter) not in (int, float)
        or not math.isfinite(diameter)
        or not 0.1 <= diameter <= 2
    ):
        raise ValueError("Diamètre de buse invalide.")
    # « origin » : posée depuis la mise en service, sans date connue.
    if installed != "origin":
        try:
            if not re.fullmatch(r"\d{4}-\d{2}-\d{2}", installed):
                raise ValueError
            datetime.date.fromisoformat(installed)
        except (TypeError, ValueError):
            raise ValueError("Date de pose invalide.") from None
    return {"material": material, "diameter": round(diameter, 2), "installed": installed}


def read_nozzle(path):
    """Renvoie la buse enregistrée, ou None si elle est absente ou illisible."""
    try:
        return _valid(json.loads(path.read_text(encoding="utf-8")))
    except (OSError, ValueError):
        return None


def update_nozzle(path, data):
    """Valide puis remplace la buse enregistrée ; renvoie la fiche écrite."""
    nozzle = _valid(data)
    private_json(path, nozzle)
    return nozzle
