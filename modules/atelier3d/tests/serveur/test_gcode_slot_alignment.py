"""Les emplacements choisis pour un G-code transféré suivent les numéros de filament du projet (#478)."""

import unittest
from types import SimpleNamespace
from unittest.mock import AsyncMock, Mock

from anycubic.cloud_functions import CloudAPIFunctions
from anycubic.gcode_file import CloudGcodeFile
from anycubic_cloud_api.data_models.printer_properties import AnycubicMaterialMapping
from anycubic_cloud_api.exceptions.exceptions import AnycubicGcodeParsingError

# Lignes recopiées (dans l'ordre du fichier) d'un G-code tranché hors ligne par Anycubic Slicer Next 2.0.0.6 :
# projet de quatre filaments dont seuls le 2 (PETG vert) et le 4 (PLA blanc) servent.
# paint_info ne garde que les filaments utilisés, avec leur numéro dans le projet ;
# les quantités et filament_type gardent les quatre filaments.
FOUR_IN_PROJECT_TWO_USED = (
    b"; filament used [mm] = 0.00, 1057.23, 0.00, 1111.64\n"
    b"; filament used [cm3] = 0.00, 2.54, 0.00, 2.67\n"
    b"; filament used [g] = 0.00, 3.15, 0.00, 3.32\n"
    b"; total filament used [g] = 6.47\n"
    b"; filament_colour = #F2754E;#00FF00;#0000FF;#FFFFFF\n"
    b"; filament_type = PLA;PETG;PLA;PLA\n"
    b'; paint_info = [{"material_type":"PETG","paint_color":[0,255,0],"paint_index":1},'
    b'{"material_type":"PLA","paint_color":[255,255,255],"paint_index":3}]\n'
)

# Même forme, projet de trois filaments dont seul le troisième sert.
THREE_IN_PROJECT_THIRD_USED = (
    b"; filament used [mm] = 0.00, 0.00, 403.85\n"
    b"; filament used [cm3] = 0.00, 0.00, 0.97\n"
    b"; filament used [g] = 0.00, 0.00, 1.20\n"
    b'; paint_info = [{"material_type":"PLA","paint_color":[0,0,255],"paint_index":2}]\n'
)


async def parse(data):
    return await CloudGcodeFile.async_read_from_file(file_bytes=data)


class SlotAlignmentTests(unittest.IsolatedAsyncioTestCase):
    async def test_quantities_follow_the_project_number(self):
        """Les grammes d'un filament sont lus à son numéro dans le projet, pas à sa position."""
        materials = (await parse(FOUR_IN_PROJECT_TWO_USED)).material_list
        self.assertEqual([m["paint_index"] for m in materials], [1, 3])
        self.assertEqual([m["filament_used"] for m in materials], [3.15, 3.32])
        self.assertEqual([m["material_type"] for m in materials], ["PETG", "PLA"])

    async def test_one_slot_per_project_filament_keeps_the_used_ones(self):
        """L'atelier demande un emplacement par filament du projet : seuls ceux utilisés partent."""
        gcode = await parse(FOUR_IN_PROJECT_TWO_USED)
        self.assertEqual(gcode.slots_for_materials([4, 6, 5, 7]), [6, 7])
        gcode = await parse(THREE_IN_PROJECT_THIRD_USED)
        self.assertEqual(gcode.slots_for_materials([0, 1, 3]), [3])

    async def test_one_slot_per_used_filament_is_kept_in_order(self):
        """Une liste déjà réduite aux filaments utilisés garde l'ordre de paint_info."""
        gcode = await parse(FOUR_IN_PROJECT_TWO_USED)
        self.assertEqual(gcode.slots_for_materials([2, 0]), [2, 0])

    async def test_all_filaments_used_follow_the_number_not_the_order(self):
        """Tous les filaments servent : l'emplacement suit paint_index, même si paint_info n'est pas trié."""
        gcode = await parse(
            b"; filament used [g] = 1.00, 2.00\n"
            b'; paint_info = [{"material_type":"PLA","paint_color":[0,0,0],"paint_index":1},'
            b'{"material_type":"PETG","paint_color":[0,0,0],"paint_index":0}]\n'
        )
        self.assertEqual([m["paint_index"] for m in gcode.material_list], [1, 0])
        self.assertEqual(gcode.slots_for_materials([5, 6]), [6, 5])

    async def test_any_other_count_is_refused(self):
        """Ni position ni numéro de projet ne sont certains : aucune correspondance n'est fabriquée."""
        gcode = await parse(FOUR_IN_PROJECT_TWO_USED)
        for slots in ([1], [0, 1, 2], [0, 1, 2, 3, 4]):
            with self.subTest(slots=slots):
                self.assertIsNone(gcode.slots_for_materials(slots))

    async def test_paint_index_is_read_in_the_project_and_a_repeat_is_refused(self):
        """Un numéro est lu dans les quantités du projet ; un numéro répété ne désigne aucun choix certain."""
        gcode = await parse(
            b"; filament used [g] = 1.00, 0.00, 0.00, 0.00, 0.00, 2.00\n"
            b'; paint_info = [{"material_type":"PLA","paint_color":[0,0,0],"paint_index":5}]\n'
        )
        self.assertEqual(gcode.slots_for_materials([0, 1, 2, 3, 4, 5]), [5])
        gcode = await parse(
            b"; filament used [g] = 1.00, 2.00, 3.00\n"
            b'; paint_info = [{"material_type":"PLA","paint_color":[0,0,0],"paint_index":0},'
            b'{"material_type":"PLA","paint_color":[0,0,0],"paint_index":0}]\n'
        )
        self.assertIsNone(gcode.slots_for_materials([0, 1, 2]))
        gcode = await parse(
            b"; filament used [g] = 1.00, 2.00\n"
            b'; paint_info = [{"material_type":"PLA","paint_color":[0,0,0],"paint_index":0},'
            b'{"material_type":"PLA","paint_color":[0,0,0],"paint_index":0}]\n'
        )
        self.assertIsNone(gcode.slots_for_materials([5, 6]))

    async def test_missing_lengths_stay_unknown_and_bad_numbers_are_refused(self):
        """Sans longueur ni volume, les grammes restent lus ; un numéro hors projet est refusé."""
        gcode = await parse(
            b"; filament used [g] = 0.00, 0.00, 1.20\n"
            b'; paint_info = [{"material_type":"PLA","paint_color":[0,0,255],"paint_index":2}]\n'
        )
        self.assertEqual(gcode.material_list[0]["filament_used"], 1.20)
        self.assertIsNone(gcode.material_list[0]["filament_used_mm"])
        self.assertIsNone(gcode.material_list[0]["filament_used_cm3"])
        for index in (b"3", b"-1", b'"0"'):
            with self.subTest(index=index):
                gcode = await parse(
                    b"; filament used [g] = 0.00, 0.00, 1.20\n"
                    b'; paint_info = [{"material_type":"PLA","paint_index":' + index + b"}]\n"
                )
                with self.assertRaises(AnycubicGcodeParsingError):
                    _ = gcode.material_list

    async def test_temporary_upload_maps_each_used_filament_to_its_chosen_slot(self):
        """Le transfert sans conservation envoie paint_index 1 et 3 vers les emplacements choisis pour eux."""
        mapping = [AnycubicMaterialMapping(6, 3.15, "PETG", 0, 255, 0, paint_index=1)]
        build = Mock(return_value=mapping)
        printer = SimpleNamespace(
            id=7, primary_multi_color_box=object(), build_mapping_for_material_list=build
        )
        send = AsyncMock(return_value="msg")
        api = SimpleNamespace(
            upload_file_to_cloud=AsyncMock(return_value=42),
            print_with_cloud_file_id=send,
        )
        api.read_gcode_file = lambda **kw: CloudAPIFunctions.read_gcode_file(api, **kw)
        response = await CloudAPIFunctions.print_and_upload_no_cloud_save(
            api,
            printer,
            file_name="fixture.gcode",
            file_bytes=FOUR_IN_PROJECT_TWO_USED,
            slot_index_list=[4, 6, 5, 7],
        )
        self.assertEqual(build.call_args.kwargs["slot_index_list"], [6, 7])
        self.assertEqual(
            [m["paint_index"] for m in build.call_args.kwargs["material_list"]], [1, 3]
        )
        self.assertEqual(send.await_args.kwargs["ams_box_mapping"], mapping)
        self.assertEqual(response.event_dict["order_msg_id"], "msg")

    async def test_temporary_upload_still_refuses_an_uncertain_list(self):
        """Une liste qui ne correspond à rien est refusée avant tout transfert."""
        printer = SimpleNamespace(id=7, primary_multi_color_box=object())
        upload = AsyncMock()
        api = SimpleNamespace(upload_file_to_cloud=upload)
        api.read_gcode_file = lambda **kw: CloudAPIFunctions.read_gcode_file(api, **kw)
        with self.assertRaises(AnycubicGcodeParsingError):
            await CloudAPIFunctions.print_and_upload_no_cloud_save(
                api,
                printer,
                file_name="fixture.gcode",
                file_bytes=FOUR_IN_PROJECT_TWO_USED,
                slot_index_list=[0, 1, 2],
            )
        upload.assert_not_awaited()


if __name__ == "__main__":
    unittest.main()
