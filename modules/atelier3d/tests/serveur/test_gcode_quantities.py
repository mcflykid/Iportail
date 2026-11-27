"""Vérifie la lecture des quantités écrites par le trancheur avant le transfert."""

import unittest
from types import SimpleNamespace

from anycubic.gcode_file import CloudGcodeFile
from anycubic.cloud_functions import CloudAPIFunctions

SINGLE_FILAMENT = (
    b"; filament used [mm] = 100.5\n"
    b"; filament used [cm3] = 0.25\n"
    b"; filament used [g] = 0.31\n"
    b'; paint_info = [{"material_type":"PLA","paint_color":[0,0,0],"paint_index":0}]\n'
)


class GcodeQuantitiesTests(unittest.IsolatedAsyncioTestCase):
    """Un G-code monofilament utilise des scalaires dans ses commentaires."""

    async def test_single_filament_metadata_is_available_for_ace_mapping(self):
        """Le transfert ACE doit pouvoir lire les trois quantités d’un G-code monofilament."""
        parsed = await CloudGcodeFile.async_read_from_file(file_bytes=SINGLE_FILAMENT)
        material = parsed.material_list[0]
        self.assertEqual(material["filament_used"], 0.31)
        self.assertEqual(material["filament_used_mm"], 100.5)
        self.assertEqual(material["filament_used_cm3"], 0.25)

    async def test_client_reads_gcode_with_workshop_class(self):
        """Le client passe par notre lecture, pas par celle de la bibliothèque amont."""
        parsed = await CloudAPIFunctions.read_gcode_file(
            SimpleNamespace(), file_name="fixture.gcode", file_bytes=SINGLE_FILAMENT
        )
        self.assertIsInstance(parsed, CloudGcodeFile)
        self.assertEqual(parsed.material_list[0]["filament_used"], 0.31)
