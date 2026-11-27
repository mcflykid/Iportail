"""Lecture G-code propre à l'atelier : fichier lu par morceaux, octets en mémoire et quantités d'une seule matière, hors de la bibliothèque amont."""

from __future__ import annotations

from typing import Any

from aiofiles import open as aio_file_open

from anycubic_cloud_api.data_models.gcode_file import AnycubicGcodeFile
from anycubic_cloud_api.exceptions.error_strings import ErrorsGcodeParsing
from anycubic_cloud_api.exceptions.exceptions import AnycubicGcodeParsingError
from anycubic_cloud_api.helpers.helpers import (
    GCODE_STRING_FIRST_ATTR_LINE,
    REX_GCODE_DATA_KEY_VALUE,
    gcode_key_value_pair_to_dict,
)


class CloudGcodeFile(AnycubicGcodeFile):
    """Reprend telles quelles nos versions de la lecture des métadonnées et de la liste des matières."""

    __slots__ = ()

    @classmethod
    async def async_read_from_file(
        cls,
        full_file_path: str | None = None,
        file_bytes: bytes | None = None,
    ) -> CloudGcodeFile:
        """Renvoie les métadonnées d’un chemin local ou de file_bytes UTF-8, à partir du marqueur de filament. Lève AnycubicGcodeParsingError si les données ou l’état requis sont invalides."""
        data_found = False
        slicer_data = {}
        metadata_size = 0

        def parse(line):
            nonlocal data_found, metadata_size
            if line.startswith(GCODE_STRING_FIRST_ATTR_LINE):
                data_found = True
            if data_found:
                fields = gcode_key_value_pair_to_dict(REX_GCODE_DATA_KEY_VALUE, line)
                if fields:
                    metadata_size += len(line)
                    if metadata_size > 4 * 1024 * 1024:
                        raise ValueError("Trop de métadonnées G-code")
                    slicer_data.update(fields)

        if full_file_path is None and file_bytes is None:
            raise AnycubicGcodeParsingError(ErrorsGcodeParsing.invalid_path_and_bytes)
        try:
            if full_file_path is not None:
                async with aio_file_open(full_file_path, mode="r") as source:
                    tail = ""
                    while chunk := await source.read(64 * 1024):
                        *lines, tail = (tail + chunk).split("\n")
                        if len(tail) > 1024 * 1024:
                            raise ValueError("Ligne G-code trop longue")
                        for line in lines:
                            if len(line) > 1024 * 1024:
                                raise ValueError("Ligne G-code trop longue")
                            parse(line)
                    if tail:
                        parse(tail)
            else:
                for line in file_bytes.decode("utf-8").split("\n"):
                    parse(line)
        except (OSError, UnicodeError, ValueError, TypeError) as error:
            raise AnycubicGcodeParsingError(
                ErrorsGcodeParsing.parse_meta_fail.format(type(error).__name__)
            ) from None

        return cls(slicer_data)

    @property
    def material_list(self) -> list[dict[str, Any]]:
        """Matériaux du G-code ; lève AnycubicGcodeParsingError si les données de peinture ou de filament manquent."""
        if self._material_list is not None:
            return self._material_list

        filament_used_g = self._quantities("filament_used_g")
        filament_used_mm = self._quantities("filament_used_mm")
        filament_used_cm3 = self._quantities("filament_used_cm3")
        ams_data = self.data.get("paint_info")

        if not ams_data:
            raise AnycubicGcodeParsingError(ErrorsGcodeParsing.empty_paint_info)

        if not filament_used_g or len(filament_used_g) < 1:
            raise AnycubicGcodeParsingError(ErrorsGcodeParsing.empty_used_filament)

        if len(filament_used_g) < len(ams_data):
            raise AnycubicGcodeParsingError(ErrorsGcodeParsing.invalid_used_filament)

        # Slicer Next 2.0.0.6 ne garde dans paint_info que les filaments utilisés, sous leur
        # numéro dans le projet (#478) : les quantités se lisent à ce numéro, qui peut sauter.
        project_count = len(filament_used_g)
        for paint in ams_data:
            index = paint.get("paint_index") if isinstance(paint, dict) else None
            if type(index) is not int or not 0 <= index < project_count:
                raise AnycubicGcodeParsingError(ErrorsGcodeParsing.invalid_used_filament)

        if not filament_used_mm or len(filament_used_mm) < project_count:
            filament_used_mm = list([None for x in range(project_count)])

        if not filament_used_cm3 or len(filament_used_cm3) < project_count:
            filament_used_cm3 = list([None for x in range(project_count)])

        self._material_list = list(
            [
                {
                    **paint_info,
                    "filament_used": filament_used_g[paint_info["paint_index"]],
                    "filament_used_mm": filament_used_mm[paint_info["paint_index"]],
                    "filament_used_cm3": filament_used_cm3[paint_info["paint_index"]],
                }
                for paint_info in ams_data
            ]
        )

        self.data["material_list"] = self._material_list

        return self._material_list

    def slots_for_materials(self, slot_index_list: list[int]) -> list[int] | None:
        """Aligne les emplacements choisis sur material_list ; None si la correspondance n’est pas certaine.

        Une liste d’un emplacement par filament du projet (ce que demande la fenêtre d’impression,
        qui lit filament_type) est lue au numéro paint_index de chaque filament utilisé ; cette
        forme passe en premier, car l’ordre de paint_info n’est pas prouvé ; un numéro répété
        la fait refuser. Sinon, une liste d’un emplacement par filament utilisé suit l’ordre de
        paint_info.
        """
        materials = self.material_list
        indices = [material["paint_index"] for material in materials]
        project_count = len(self._quantities("filament_used_g"))
        if len(slot_index_list) == project_count:
            if len(set(indices)) != len(indices):
                return None
            return [slot_index_list[index] for index in indices]
        if len(slot_index_list) == len(materials):
            return list(slot_index_list)
        return None

    def _quantities(self, key: str) -> list[Any]:
        """Quantités par filament du projet ; Slicer Next écrit un scalaire pour un projet d’un seul filament."""
        values = self.data.get(key)
        if type(values) in (int, float):
            return [values]
        return values if isinstance(values, list) else []
