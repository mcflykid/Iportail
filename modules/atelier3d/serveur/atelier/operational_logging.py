# SPDX-License-Identifier: GPL-3.0-or-later
"""Événements de journal nommés, avec des champs de diagnostic explicitement autorisés."""

from __future__ import annotations

import re


def _safe_value(name, value):
    """Valide un champ de diagnostic selon son type et sa forme autorisés."""
    if name == "error_type":
        return (
            value
            if isinstance(value, str) and re.fullmatch(r"[A-Za-z][A-Za-z0-9_]{0,63}", value)
            else None
        )
    if name == "outcome":
        return (
            value
            if isinstance(value, str)
            and len(value) <= 48
            and re.fullmatch(r"[A-Za-zÀ-ÿ0-9_-]+", value)
            else None
        )
    return None


def log_event(logger, level, event, *, message, **fields):
    """Écrit un événement statique ; les champs inconnus ou mal formés sont écartés."""
    if not isinstance(event, str) or not re.fullmatch(r"[a-z][a-z0-9_]{0,63}", event):
        raise ValueError("Nom d’événement invalide")
    safe_fields = {}
    for name, value in fields.items():
        safe = _safe_value(name, value)
        if safe is not None:
            safe_fields[name] = safe
    logger.log(
        level,
        str(message),
        extra={"_operational_event": event, "_operational_fields": safe_fields},
    )
