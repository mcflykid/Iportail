"""Demandes d'ordre propres à l'atelier, construites sur celles de la bibliothèque amont laissée intacte."""

from __future__ import annotations

from typing import Any

from anycubic_cloud_api.data_models.orders import (
    AnycubicCameraSession,
    AnycubicStartPrintRequestLocal,
)


class AnycubicStartPrintRequestLocalPrepared(AnycubicStartPrintRequestLocal):
    """Lancement d'un fichier interne avec les options de préparation choisies dans l'atelier."""

    __slots__ = ("_preparation",)

    def __init__(self, preparation: dict[str, int] | None = None, **kwargs: Any) -> None:
        """Mémorise les options de préparation ; sans options, la demande reste celle de l'amont."""
        super().__init__(**kwargs)
        self._preparation = preparation or {}

    @property
    def task_settings(self) -> dict[str, Any]:
        """Conserve les options historiques et les valeurs explicites du lancement mémoire."""
        return {**super().task_settings, **self._preparation}


class AnycubicCameraSessionPrivate(AnycubicCameraSession):
    """Session caméra dont le résumé et l'affichage ne révèlent aucun identifiant ni code d'accès."""

    __slots__ = ("_msg_id",)

    def __init__(self, *args: Any, msg_id: str | int | None = None, **kwargs: Any) -> None:
        """Mémorise la référence de corrélation MQTT en plus des champs de l'amont."""
        super().__init__(*args, **kwargs)
        self._msg_id = str(msg_id) if msg_id is not None else None

    @property
    def msg_id(self) -> str | None:
        """Référence privée de corrélation MQTT ; n’entre ni dans data ni dans les diagnostics."""
        return self._msg_id

    @property
    def safe_summary(self) -> dict[str, Any]:
        """Renvoie uniquement la présence des champs ; canaux, identifiants et clés restent privés."""
        return {
            "transport": "Agora",
            "has_appid": bool(self.appid),
            "has_channel": bool(self.channel),
            "has_rtc_token": bool(self.rtc_token),
            "has_encryption_kdf_salt": bool(self.encryption_kdf_salt),
            "has_encryption_key": bool(self.encryption_key),
            "has_encryption_mode": bool(self.encryption_mode),
        }

    def __repr__(self) -> str:
        """Un diagnostic ne doit jamais sérialiser les références ou secrets temporaires du flux."""
        return f"AnycubicCameraSession({self.safe_summary!r})"
