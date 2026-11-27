"""Projet d’impression propre à l’atelier : compteurs en direct, valeurs « non communiquées » et aperçu, hors de la bibliothèque amont."""

from __future__ import annotations

import time
from typing import TYPE_CHECKING, Any

from anycubic_cloud_api.const.enums import AnycubicPrintStatus
from anycubic_cloud_api.data_models.project import AnycubicProject

if TYPE_CHECKING:
    from anycubic_cloud_api.data_models.consumable import AnycubicConsumableData


# Trois cycles REST de 60 s : au-delà, un MQTT muet ne doit plus figer la progression.
LIVE_COUNTERS_TTL_SECONDS = 180


def _reported_int(value: Any) -> int | None:
    """Renvoie un compteur entier déclaré, ou None ; Anycubic envoie -1 pour « non communiqué »."""
    try:
        number = int(value)
    except (TypeError, ValueError):
        return None
    return number if number >= 0 else None


class CloudProject(AnycubicProject):
    """Reprend nos versions du suivi d’un projet : MQTT récent prioritaire, -1 ignoré, chemin d’aperçu exact, limites de ventilateur."""

    __slots__ = (
        "_live_counters_at",
        "_preview_filename",
        "_fan_limits",
    )

    def __init__(self, *args: Any, **kwargs: Any) -> None:
        """Initialise le projet amont, puis nos données locales ; le chemin d’aperçu vient de set_filename."""
        self._live_counters_at: float | None = None
        super().__init__(*args, **kwargs)
        self._fan_limits: dict[str, Any] = {}

    def _set_remain_time(self, remain_time: int | str | None) -> None:
        self._remain_time = _reported_int(remain_time)

    def set_filename(self, filename: str) -> None:
        """Conserve le chemin natif pour l’aperçu et le nom d’affichage sans extension."""
        self._preview_filename = str(filename) if filename is not None else None
        super().set_filename(filename)

    def update_extra_data(self, data: dict[str, Any] | None) -> None:
        """Applique les détails supplémentaires du projet reçus du cloud."""
        super().update_extra_data(data)
        if data is None:
            return
        # L’atelier officiel lit ces limites à la racine de /v2/project/info (format non vu sur la machine).
        self._fan_limits = {
            key: data.get(key) for key in ("fan_limit", "aux_fan_limit", "box_fan_limit")
        }

    def update_with_project(self, update_project: AnycubicProject | None) -> bool:
        """Renvoie True si le projet de même identifiant a pu compléter l’état courant, False sinon."""
        if update_project is None:
            return False

        if update_project.id != self._id:
            return False

        # L’instantané REST peut dater d’avant le dernier rapport MQTT : il ne doit pas faire reculer le suivi.
        same_run = self.print_in_progress and update_project.print_in_progress
        live = self._live_counters() if same_run and self._live_counters_fresh() else None
        floor = self._progress if same_run else None

        super().update_with_project(update_project)
        # L’amont reprend le nom sans extension ; l’aperçu a besoin du chemin exact.
        self.set_filename(update_project.preview_filename or update_project._gcode_name)

        if live is not None:
            self._restore_live_counters(live)
        if floor is not None and self._progress < floor:
            self._progress = floor

        return True

    def _live_counters_fresh(self) -> bool:
        return (
            self._live_counters_at is not None
            and time.monotonic() - self._live_counters_at < LIVE_COUNTERS_TTL_SECONDS
        )

    def _live_counters(self) -> dict[str, Any]:
        return {
            "progress": self._progress,
            "remain_time": self._remain_time,
            "curr_layer": self._settings.get("curr_layer"),
            "total_layers": self._settings.get("total_layers"),
        }

    def _restore_live_counters(self, live: dict[str, Any]) -> None:
        self._progress = live["progress"]
        self._remain_time = live["remain_time"]
        for key in ("curr_layer", "total_layers"):
            if live[key] is not None:
                self._settings[key] = live[key]

    def update_with_mqtt_print_status_data(
        self,
        print_status: AnycubicPrintStatus,
        mqtt_data: AnycubicConsumableData | None = None,
        paused: int | None = None,
        reason: str | None = None,
    ) -> None:
        """Consomme un rapport MQTT d’impression et actualise les données locales du projet."""
        self._print_status = int(print_status)

        if paused is not None:
            self._set_pause(paused)

        if reason is not None:
            self._set_reason(reason)

        if not mqtt_data:
            return

        # Ces métadonnées cloud décrivent le fichier, sans être nécessaires à l’état du projet.
        mqtt_data.get("file_root_path")
        mqtt_data.get("filetype")

        # Un -1 ne doit pas effacer la dernière valeur connue ni passer pour une couche ou une durée nulle.
        for key in ("curr_layer", "total_layers"):
            if key in mqtt_data and (value := _reported_int(mqtt_data[key])) is not None:
                self._settings[key] = value
                self._live_counters_at = time.monotonic()

        if "filename" in mqtt_data:
            self.set_filename(mqtt_data["filename"])
        elif "display_filename" in mqtt_data:
            self.set_filename(mqtt_data["display_filename"])

        if "print_time" in mqtt_data:
            self._print_time = int(mqtt_data["print_time"])

        if (
            "progress" in mqtt_data
            and (progress := _reported_int(mqtt_data["progress"])) is not None
        ):
            self._progress = progress
            self._live_counters_at = time.monotonic()

        if (
            "remain_time" in mqtt_data
            and (remain := _reported_int(mqtt_data["remain_time"])) is not None
        ):
            self._remain_time = remain
            self._live_counters_at = time.monotonic()

        if "supplies_usage" in mqtt_data:
            self._set_print_setting("supplies_usage", int(mqtt_data["supplies_usage"]))

        # Des firmwares récents joignent des métadonnées 3MF/Slicer aux états d’impression.
        # Ces valeurs restent informatives ; les consommer évite les alertes répétées de champs MQTT inconnus.
        for metadata_key in (
            "origin3mf",
            "resume_needs_unpack",
            "slicer",
            "source_type",
            "temp_dir",
            "temp_gcode",
        ):
            if metadata_key in mqtt_data:
                mqtt_data[metadata_key]

        if "source_info" in mqtt_data:
            mqtt_data["source_info"].force_empty()
            mqtt_data["source_info"]

    @property
    def preview_filename(self) -> str | None:
        """Chemin constructeur exact du fichier ; réservé aux consultations d’aperçu côté serveur."""
        return self._preview_filename

    @property
    def print_approximate_completion_time(self) -> int | None:
        """Renvoie l’heure estimée de fin, ou None tant qu’aucune estimation n’est disponible."""
        if self._end_time and self._end_time > 0:
            return self._end_time

        if self._remain_time is None or self._remain_time <= 0:
            return None

        return int(time.time() + (self._remain_time * 60))

    @property
    def print_in_progress(self) -> bool:
        """Indique si l’état du projet appartient aux phases d’impression actives."""
        return (
            self._print_status == AnycubicPrintStatus.Printing
            or self._print_status == AnycubicPrintStatus.Downloading
            or self._print_status == AnycubicPrintStatus.Checking
            or self._print_status == AnycubicPrintStatus.Preheating
            or self._print_status == AnycubicPrintStatus.Leveling
        )

    @property
    def print_is_paused(self) -> bool:
        """Indique si le projet actif est en pause."""
        return self._pause not in (None, 0) and self.print_in_progress

    @property
    def print_current_layer(self) -> int | None:
        """Numéro de la couche actuellement imprimée."""
        return _reported_int(self._get_print_setting("curr_layer"))

    @property
    def print_total_layers(self) -> int | None:
        """Nombre total de couches du projet."""
        return _reported_int(self._get_print_setting("total_layers"))

    @property
    def fan_limits(self) -> dict[str, Any]:
        """Limites de ventilateur brutes annoncées par le Cloud, non validées."""
        return dict(self._fan_limits)
