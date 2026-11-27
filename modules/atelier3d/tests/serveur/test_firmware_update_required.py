"""Transmission de l’obligation de mise à jour dans la réponse d’état."""

import json
import unittest
from types import SimpleNamespace
from unittest.mock import patch

import server
from anycubic.printer import CloudPrinter
from anycubic_cloud_api.data_models.printer_properties import AnycubicMachineFirmwareInfo
from imprimante import printer_engine
from imprimante.release_notes import ReleaseNotes


class FirmwareUpdateRequiredTests(unittest.IsolatedAsyncioTestCase):
    """Vérifie les valeurs JSON exposées pour l’imprimante et chaque ACE."""

    async def test_status_serializes_force_update_independently_of_cached_notes(self):
        """Le relevé courant peut contredire une note en cache qui disait « obligatoire »."""
        report = {
            "need_update": 1,
            "firmware_version": "1.0.0",
            "target_version": "1.1.0",
        }
        printer_fw, first_ace_fw, second_ace_fw = [
            AnycubicMachineFirmwareInfo.from_json(
                {**report, "force_update": "1", "update_desc": "Note fictive"}
            )
            for _ in range(3)
        ]
        engine = printer_engine.Engine()
        engine.printer = SimpleNamespace(
            id=1,
            key="fixture",
            machine_name="Imprimante fictive",
            multi_color_box=[],
            fw_version=printer_fw,
            multi_color_box_fw_version=[first_ace_fw, second_ace_fw],
        )
        with (
            patch.object(server, "engine", engine),
            patch.object(printer_engine, "NOTES", ReleaseNotes(fallback={})),
        ):
            await server.status(None)
            for reported, expected in (
                (({"force_update": True}, {"force_update": "0"}, {}), (True, False, None)),
                (({"force_update": False}, {}, {"force_update": "1"}), (False, None, True)),
                (({}, {"force_update": "true"}, {"force_update": "false"}), (None, True, False)),
                (({"force_update": "?"}, {"force_update": 2}, {"force_update": []}), (None,) * 3),
            ):
                with self.subTest(reported=reported):
                    for firmware, fields in zip(
                        (printer_fw, first_ace_fw, second_ace_fw), reported, strict=True
                    ):
                        firmware.update_from_json({**report, **fields})
                    response = await server.status(None)
                    printer = json.loads(response.body)["printer"]
                    first_ace, second_ace = printer["ace_updates"]
                    self.assertIs(printer["firmware_update_available"], True)
                    self.assertIs(printer["firmware_notes"]["required"], True)
                    self.assertIs(printer["firmware_update_required"], expected[0])
                    for ace, required in zip((first_ace, second_ace), expected[1:], strict=True):
                        self.assertIs(ace["available"], True)
                        self.assertIs(ace["notes"]["required"], True)
                        self.assertIs(ace["firmware_update_required"], required)

    async def test_status_keeps_conflicting_ace_version_data_unknown(self):
        """Un indicateur faux ne prouve pas « à jour » si la cible diffère encore."""
        current = AnycubicMachineFirmwareInfo.from_json(
            {
                "need_update": 0,
                "firmware_version": "1.1.36",
                "target_version": "1.1.37",
            }
        )
        same = AnycubicMachineFirmwareInfo.from_json(
            {
                "need_update": 0,
                "firmware_version": "1.1.36",
                "target_version": "1.1.36",
            }
        )
        unverified = SimpleNamespace(
            _need_update=None,
            update_available=False,
            firmware_version="1.1.36",
            available_version=None,
        )
        unexpected_flag = AnycubicMachineFirmwareInfo.from_json(
            {"need_update": 2, "firmware_version": "1.1.36", "target_version": "1.1.36"}
        )
        engine = printer_engine.Engine()
        engine.printer = SimpleNamespace(
            id=1,
            key="fixture",
            machine_name="Imprimante fictive",
            multi_color_box=[],
            fw_version=current,
            multi_color_box_fw_version=[current, same, unverified, unexpected_flag],
        )
        with (
            patch.object(server, "engine", engine),
            patch.object(printer_engine, "NOTES", ReleaseNotes(fallback={})),
        ):
            response = await server.status(None)

        printer = json.loads(response.body)["printer"]
        self.assertIsNone(printer["firmware_update_available"])
        self.assertIsNone(printer["ace_updates"][0]["available"])
        self.assertIs(printer["ace_updates"][1]["available"], False)
        self.assertIsNone(printer["ace_updates"][2]["available"])
        self.assertIsNone(printer["ace_updates"][3]["available"])

    async def test_partial_cloud_report_does_not_refresh_cached_firmware_values(self):
        """Un relevé Cloud sans données firmware ne rend pas les anciennes valeurs fraîches."""
        firmware = AnycubicMachineFirmwareInfo.from_json(
            {
                "need_update": 0,
                "firmware_version": "1.1.36",
                "target_version": "1.1.36",
            }
        )
        engine = printer_engine.Engine()
        data = {
            "id": 1,
            "name": "Machine fictive",
            "key": "fixture",
            "machine_type": 20025,
            "model": "Anycubic Kobra S1",
            "img": None,
            "device_status": 1,
            "is_printing": 0,
            "type_function_ids": [],
            "version": None,
            "multi_color_box_version": None,
        }
        api = SimpleNamespace(
            printer_info_for_id=unittest.mock.AsyncMock(return_value={"data": data}),
            get_latest_project=unittest.mock.AsyncMock(return_value=None),
        )
        engine.printer = CloudPrinter(
            api_parent=api,
            id=1,
            machine_type=20025,
            machine_name="Anycubic Kobra S1",
            device_status=1,
            ignore_init_errors=True,
        )
        engine.printer._fw_version = firmware
        engine.printer._multi_color_box_fw_version = [firmware]
        await engine.refresh_printer_details()
        self.assertEqual(engine.printer.fw_version.firmware_version, "1.1.36")
        with (
            patch.object(server, "engine", engine),
            patch.object(printer_engine, "NOTES", ReleaseNotes(fallback={})),
        ):
            response = await server.status(None)

        printer = json.loads(response.body)["printer"]
        self.assertIsNone(printer["firmware"])
        self.assertIsNone(printer["firmware_available"])
        self.assertIsNone(printer["firmware_update_available"])
        self.assertIsNone(printer["ace_updates"][0]["current"])
        self.assertIsNone(printer["ace_updates"][0]["target"])
        self.assertIsNone(printer["ace_updates"][0]["available"])
        self.assertIsNone(printer["multi_color_box_fw_version"])

        # Un dictionnaire est aussi la forme normale d'un rapport pour un seul ACE.
        data.pop("version")
        valid = {"firmware_version": "1.1.37", "need_update": 0, "box_id": 0}
        data["multi_color_box_version"] = valid
        await engine.refresh_printer_details()
        with patch.object(server, "engine", engine):
            printer = json.loads((await server.status(None)).body)["printer"]
        self.assertIsNone(printer["firmware"])
        self.assertEqual(printer["ace_updates"][0]["current"], "1.1.37")
        self.assertIs(printer["ace_updates"][0]["available"], False)

        # Une case incomplète ne doit ni interrompre le relevé ni déplacer l'autre ACE.
        data["version"] = {"need_update": "inconnu"}
        data["multi_color_box_version"] = [
            {"need_update": 0, "box_id": 0},
            {**valid, "box_id": 1, "firmware_version": "2.0.0"},
        ]
        await engine.refresh_printer_details()
        with patch.object(server, "engine", engine):
            printer = json.loads((await server.status(None)).body)["printer"]
        self.assertIsNone(printer["firmware_update_available"])
        self.assertIsNone(printer["ace_updates"][0]["current"])
        self.assertIsNone(printer["multi_color_box_fw_version"])
        self.assertEqual(printer["ace_updates"][1]["current"], "2.0.0")
        self.assertEqual(printer["secondary_multi_color_box_fw_version"], "2.0.0")

        # Le deuxième ACE peut être le premier à répondre sur un modèle neuf.
        engine.printer._multi_color_box_fw_version = []
        data["multi_color_box_version"] = {**valid, "box_id": 1}
        await engine.refresh_printer_details()
        self.assertIsNone(engine.printer.primary_multi_color_box_fw_firmware_version)
        self.assertIsNone(engine.printer.primary_multi_color_box_fw_total_progress)
        self.assertIsNone(engine.printer.multi_color_box_fw_version[0].update_available)
        self.assertEqual(engine.printer.secondary_multi_color_box_fw_firmware_version, "1.1.37")
        data["multi_color_box_version"] = {**valid, "box_id": 0}
        await engine.refresh_printer_details()
        self.assertEqual(engine.printer.primary_multi_color_box_fw_firmware_version, "1.1.37")
