"""Boîte ACE propre à l’atelier : séchage décompté, bobines RFID et relevés partiels, hors de la bibliothèque amont."""

from __future__ import annotations

from math import ceil
from time import monotonic
from typing import Any

from anycubic_cloud_api.data_models.printer_properties import (
    AnycubicDryingStatus,
    AnycubicMaterialMapping,
    AnycubicMultiColorBox,
    AnycubicSpoolInfo,
)
from anycubic_cloud_api.exceptions.error_strings import ErrorsDataParsing
from anycubic_cloud_api.exceptions.exceptions import AnycubicAPIError, AnycubicDataParsingError


class CloudDryingStatus(AnycubicDryingStatus):
    """Reprend nos versions du séchage : durée en secondes possible et décompte local de la fin."""

    __slots__ = ("_expires_at",)

    def __init__(
        self,
        status: int,
        target_temp: int,
        duration: int,
        remain_time: int,
        *,
        count_down: bool = False,
    ) -> None:
        """Initialise l’état amont, puis l’échéance locale quand count_down demande un décompte."""
        super().__init__(status, target_temp, duration, remain_time)
        self._expires_at = (
            monotonic() + self._remain_time * 60 if count_down and self._remain_time > 0 else None
        )

    @classmethod
    def from_json(
        cls,
        data: dict[str, Any] | None,
        *,
        duration_in_seconds: bool = False,
        count_down: bool = False,
    ) -> AnycubicDryingStatus | None:
        """Construit AnycubicDryingStatus depuis data ; renvoie None si data vaut None, lève KeyError si un champ requis manque."""
        if data is None:
            return None

        duration = int(data.get("duration", 0))
        data.get("humidity")
        return cls(
            status=data["status"],
            target_temp=data.get("target_temp", 0),
            duration=duration // 60 if duration_in_seconds else duration,
            remain_time=data.get("remain_time", 0),
            count_down=count_down,
        )

    @property
    def is_drying(self) -> bool:
        """Indique si le séchage ACE est actif."""
        return self._status == 1 and (self._expires_at is None or monotonic() < self._expires_at)

    @property
    def remaining_time(self) -> int:
        """Temps de séchage restant en minutes."""
        if self._status == 1 and self._expires_at is not None:
            return max(0, ceil((self._expires_at - monotonic()) / 60))
        return self._remain_time if self.is_drying else 0


class CloudSpoolInfo(AnycubicSpoolInfo):
    """Ajoute la référence et l’origine RFID d’une bobine."""

    __slots__ = ()

    @property
    def sku(self) -> str:
        """Référence constructeur brute, réservée à la résolution de fiche côté serveur."""
        return self._sku

    @property
    def rfid(self) -> bool | None:
        """Distingue l’identification verrouillée par l’ACE des réglages manuels et états inconnus."""
        return {0: True, 1: False}.get(self._edit_status)


class CloudMultiColorBox(AnycubicMultiColorBox):
    """Reprend nos versions de la boîte ACE : séchage, bobines, relevé partiel et correspondances."""

    __slots__ = ()

    def __init__(
        self,
        id: int,
        status: int,
        model_id: int,
        auto_feed: int,
        loaded_slot: int,
        feed_status: dict[str, Any] | None,
        temp: int,
        drying_status: dict[str, Any] | None,
        curr_nozzle_temp: int | None,
        target_nozzle_temp: int | None,
        slots: list[dict[str, Any]],
    ) -> None:
        """Initialise la boîte amont, puis relit ses bobines comme bobines de l’atelier. Lève AnycubicDataParsingError si les paramètres sont incompatibles."""
        super().__init__(
            id,
            status,
            model_id,
            auto_feed,
            loaded_slot,
            feed_status,
            temp,
            drying_status,
            curr_nozzle_temp,
            target_nozzle_temp,
            slots,
        )
        # L’amont a déjà validé chaque bobine : la relire ne peut plus échouer.
        self._slots = [CloudSpoolInfo.from_json(x) for x in slots]

    def set_drying_status(
        self,
        drying_status: dict[str, Any] | None,
        *,
        duration_in_seconds: bool = False,
        count_down: bool = False,
    ) -> AnycubicDryingStatus | None:
        """Renvoie le nouvel état ; les rapports Kobra X peuvent exprimer duration en secondes et nécessiter un décompte local."""
        self._drying_status = CloudDryingStatus.from_json(
            drying_status,
            duration_in_seconds=duration_in_seconds,
            count_down=count_down,
        )
        return self._drying_status

    def update_slots_with_mqtt_data(self, slot_list: list[dict[str, Any]] | None) -> None:
        """Actualise les bobines concernées par un rapport MQTT partiel. Lève AnycubicDataParsingError si les données ou l’état requis sont invalides."""
        if slot_list is None:
            return

        # Les rapports partiels identifient le logement, même quand la liste initiale est incomplète.
        slots = {spool.index: spool for spool in self._slots}
        for slot in slot_list:
            if spool := CloudSpoolInfo.from_json(slot):
                slots[spool.index] = spool
            else:
                raise AnycubicDataParsingError(ErrorsDataParsing.ace.format(slot_list))
        self._slots = [slots[index] for index in sorted(slots)]

    def build_mapping_for_material_list(
        self,
        slot_index_list: list[int],
        material_list: list[dict[str, Any]],
    ) -> list[AnycubicMaterialMapping]:
        """Associe les matériaux aux indices physiques ; lève AnycubicAPIError si un logement manque."""
        box_slots = {slot.index: slot for slot in self.slots}
        ams_box_mapping = list()

        for x, mat_conf in enumerate(material_list):
            slot_index = slot_index_list[x]
            spool_index = slot_index
            slot_index = slot_index - (4 * self.box_id)

            if slot_index < 0 or slot_index > 3:
                continue

            if slot_index not in box_slots:
                raise AnycubicAPIError("Emplacement ACE absent du relevé.")
            ams_slot = box_slots[slot_index]
            material = AnycubicMaterialMapping(
                spool_index=spool_index,
                filament_used=mat_conf["filament_used"],
                material_type=mat_conf["material_type"],
                color_red=ams_slot.color_red,
                color_green=ams_slot.color_green,
                color_blue=ams_slot.color_blue,
                paint_index=mat_conf["paint_index"],
            )
            ams_box_mapping.append(material)

        return ams_box_mapping

    @property
    def spool_info_object(self) -> list[dict[str, Any]] | None:
        """Bobines sérialisées pour l’affichage."""
        if not self._slots or len(self._slots) < 1:
            return None

        spool_list = list(
            [
                {
                    "material_type": slot.material_type,
                    "color": slot.color,
                    "status": slot.status,
                    "spool_loaded": slot.spool_loaded,
                    "rfid": slot.rfid,
                    "local_slot": slot.index + 1,
                    "slot": slot.index + 1,
                    "display_slot": slot.index + 1,
                    "box_id": self.box_id,
                }
                for slot in self._slots
            ]
        )
        return spool_list
