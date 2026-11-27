"""Lecture de la réponse de lancement d'impression sans modifier la bibliothèque amont."""

from __future__ import annotations

from typing import Any


def order_msg_id(response: Any) -> str | None:
    """Renvoie l'identifiant d'ordre confirmé par le cloud, ou None si la réponse est absente ou sans identifiant."""
    if not response:
        return None
    event = getattr(response, "event_dict", None)
    return event.get("order_msg_id") if event else None
