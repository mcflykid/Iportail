"""Copie simple des rapports MQTT propre à l’atelier, hors de la bibliothèque amont."""

from __future__ import annotations

from typing import Any

from anycubic_cloud_api.data_models.consumable import AnycubicConsumableData


def plain_data(value: Any) -> Any:
    """Renvoie une copie en dict et list Python simples ; les blocs MQTT imbriqués sont des UserDict."""
    # Comme anycubic-cloud-api 0.4.37 : un test isinstance(x, dict) refuse un AnycubicConsumableData.
    if isinstance(value, AnycubicConsumableData):
        keys = list(value._consumed_data) + [k for k in value.data if k not in value._consumed_data]
        return {key: plain_data(value[key]) for key in keys}
    if isinstance(value, list):
        return [plain_data(item) for item in value]
    return value
