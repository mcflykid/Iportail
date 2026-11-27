"""Tests isolés : adapter, sans commande physique ni connexion au cloud."""

from anycubic.printer import CloudPrinter
from anycubic_cloud_api.exceptions.exceptions import AnycubicAPIError
from anycubic.cloud_extras import CloudExtras
from imprimante.native_controls import ai_payload, axis_payload
from notifications.notification_service import history_entry
from imprimante.printer_values import filepath, integer
from imprimante.printer_files import MQTTReplies, cloud_files
import asyncio, importlib.util, pathlib, time, unittest
from types import SimpleNamespace
from unittest.mock import AsyncMock

spec = importlib.util.spec_from_file_location(
    "adapter", pathlib.Path(__file__).resolve().parents[2] / "serveur" / "server.py"
)
adapter = importlib.util.module_from_spec(spec)
spec.loader.exec_module(adapter)


class AdapterTests(unittest.IsolatedAsyncioTestCase):
    """Vérifications des garde-fous de l’adaptateur web et de ses conversions de données."""

    async def asyncSetUp(self):
        """Prépare les doublures et l’état asynchrone isolés pour chaque scénario."""
        self.e = adapter.Engine()
        self.p = SimpleNamespace(
            connected_ace_units=1,
            is_available=True,
            latest_project=object(),
            latest_project_print_in_progress=True,
            print_slot_numbers_to_indices=lambda v: [x - 1 for x in v],
        )
        self.e.printer = self.p
        self.e.api = SimpleNamespace()

    async def test_measurement_routing_rejects_retained_and_unprocessed_reports(self):
        """Le routeur n’attribue la mesure qu’après traitement, sur la boucle du moteur."""
        import json
        from unittest.mock import patch

        self.p.key = "device-fixture"
        self.p.printer_online = True
        self.p.curr_nozzle_temp = 0
        self.p.multi_color_box = []
        self.e.measurement_loop = asyncio.get_running_loop()
        applied = asyncio.Event()
        observe = self.e.measurements.mqtt

        def save(*args):
            observe(*args)
            applied.set()

        self.e.measurements.mqtt = save
        api = object.__new__(adapter.CloudPageAPI)
        api.cloud_engine = self.e
        api.measurement_epoch = object()
        self.e.api = api
        api._mqtt_client = SimpleNamespace(is_connected=lambda: True)
        message = SimpleNamespace(
            topic="anycubic/anycubicCloud/v1/printer/app/20025/device-fixture/tempature",
            payload=json.dumps(
                {
                    "type": "tempature",
                    "action": "auto",
                    "state": "done",
                    "data": {"curr_nozzle_temp": 0},
                }
            ).encode(),
            retain=True,
        )

        def routed(_message):
            api.cloud_printer_updated()

        def reading():
            return self.e.snapshot()["printer"]["measurement_freshness"]["curr_nozzle_temp"]

        with patch.object(adapter.CloudMQTTTransport, "_mqtt_message_router", side_effect=routed):
            api._mqtt_message_router(message)
            await asyncio.sleep(0)
            self.assertEqual(reading()["state"], "missing")
            message.retain = False
            await asyncio.to_thread(api._mqtt_message_router, message)
        await asyncio.wait_for(applied.wait(), 1)
        self.assertEqual(reading()["state"], "fresh")
        api._mqtt_client = SimpleNamespace(is_connected=lambda: False)
        self.assertEqual(reading()["state"], "stale")
        self.e.measurements = type(self.e.measurements)()
        with patch.object(adapter.CloudMQTTTransport, "_mqtt_message_router"):
            api._mqtt_message_router(message)
            await asyncio.sleep(0)
        self.assertEqual(reading()["state"], "missing")

    async def test_drying_exception_clears_observation(self):
        """Un transport interrompu ne laisse pas l’interface en attente d’une confirmation."""
        from imprimante.printer_commands import execute_command

        self.e.api.measurement_epoch = object()
        self.p.multi_color_box_drying_start = AsyncMock(side_effect=TimeoutError)
        with self.assertRaises(TimeoutError):
            await execute_command(self.e, "dry-start", {"hours": 2, "temperature": 50})
        self.assertIsNone(self.e.measurements.drying_observation(0, self.e.api.measurement_epoch))

    async def test_retired_axis_query_cannot_update_printer_freshness(self):
        """Un rapport tardif de l’ancienne consultation ne rafraîchit pas la machine."""
        import json
        from unittest.mock import Mock, patch

        self.e.printer.key = "fixture-device"
        self.e.printer.multi_color_box = []
        self.e.mqtt_changed = Mock()
        self.e.mqtt_replies.receive = Mock()
        api = object.__new__(adapter.CloudPageAPI)
        api.cloud_engine = self.e
        message = SimpleNamespace(
            topic="anycubic/anycubicCloud/v1/printer/app/20025/fixture-device/axis",
            payload=json.dumps({"type": "axis", "action": "query"}).encode(),
            retain=False,
        )
        with patch.object(adapter.CloudMQTTTransport, "_mqtt_message_router") as generic:
            api._mqtt_message_router(message)
        generic.assert_not_called()
        self.e.mqtt_changed.assert_not_called()
        self.e.mqtt_replies.receive.assert_not_called()
        routes = {route.resource.canonical for route in adapter.app.router.routes()}
        self.assertNotIn("/imprimante-api/axis-position", routes)
        self.assertNotIn("axis_query_supported", self.e.snapshot()["printer"])

    async def test_stop_during_recognized_stored_preparation_is_scoped_to_new_project(self):
        """Autorise l’arrêt uniquement pour la nouvelle tâche mémoire correspondante."""
        project = SimpleNamespace(id=2, name="fixture.gcode", print_status="unknown")
        self.p.id = 1
        self.p.printer_online = True
        self.p.is_busy = True
        self.p.latest_project_print_in_progress = False
        self.p.latest_project = project
        self.p.update_info_from_api = AsyncMock()
        key = self.e.command_project_key()
        self.e.stored_print_trace = (
            self.p,
            {"cloud_accepted": True},
            "fixture",
            "old",
            "fixture.gcode.3mf",
            time.monotonic(),
        )
        self.assertIs(await self.e.verify_active_project("cancel", key), project)
        with self.assertRaises(ValueError):
            await self.e.verify_active_project("pause", key)
        project.print_status = "failed"
        with self.assertRaises(ValueError):
            await self.e.verify_active_project("cancel", key)
        project.print_status = "unknown"
        project.name = "other.gcode"
        with self.assertRaises(ValueError):
            await self.e.verify_active_project("cancel", key)

    async def test_pending_stored_print_refreshes_delayed_project_only_at_bounded_intervals(self):
        """Le relevé de préparation peut arriver avant le prochain cycle Cloud normal."""
        self.p.id = 1
        self.p.printer_online = True
        self.p.is_busy = True
        self.p.latest_project_print_in_progress = False
        self.p.latest_project = SimpleNamespace(id=1, name="old.gcode", print_status="failed")
        self.e.stored_print_trace = (
            self.p,
            {"cloud_accepted": True},
            "fixture",
            self.e.command_project_key(),
            "new.gcode.3mf",
            time.monotonic(),
        )
        fresh = SimpleNamespace(id=2, name="new.gcode", print_status="unknown")

        async def refresh():
            self.p.latest_project = fresh

        self.p.update_info_from_api = AsyncMock(side_effect=refresh)
        await self.e.refresh_pending_stored_project()
        await self.e.refresh_pending_stored_project()
        self.p.update_info_from_api.assert_awaited_once()
        self.assertTrue(self.e.stored_print_preparing())

    async def test_stored_print_diagnostic_only_exposes_comparison_results(self):
        """Un nouveau projet peut porter le nom sans extension finale, sans publier ce nom."""
        from aiohttp import web
        from aiohttp.test_utils import TestClient, TestServer

        app = web.Application()
        app[adapter.COMMAND_MQTT_KEY] = SimpleNamespace(
            print_starts={("fixture", "request"): time.time()}
        )
        self.e.snapshot = lambda: {
            "printer": {"job_name": "private-witness.gcode", "command_project": "new-project"}
        }
        self.e.stored_print_trace = (
            self.p,
            {"cloud_accepted": True, "serialized_preparation": {"camera_timelapse": 1}},
            "request",
            "old-project",
            "private-witness.gcode.3mf",
            time.monotonic(),
        )

        async def diagnostic(request):
            request["selected_engine"] = self.e
            request["printer_key"] = "fixture"
            return await adapter.diagnostic(request)

        app.router.add_get("/diagnostic", diagnostic)
        async with TestClient(TestServer(app)) as client:
            async with client.get("/diagnostic?developer=1") as response:
                self.assertNotIn("private-witness", await response.text())
                trace = (await response.json())["developer"]["last_stored_print"]
        self.assertTrue(trace["matches_active_job"])
        self.assertTrue(trace["fresh_project_reported"])
        self.assertTrue(trace["expected_file_reported"])
        self.assertFalse(trace["preparation_identified"])
        self.assertTrue(trace["option_evidence"]["timelapse_requested"])
        self.assertIsNone(trace["option_evidence"]["timelapse_artifact_observed"])
        self.assertFalse(trace["option_evidence"]["combined_drying_available"])

    async def test_status_reports_which_origins_the_machine_confirmed(self):
        """L’état n’annonce une origine « confirmée » que d’après le rapport de la machine pour cette imprimante."""
        from aiohttp import web
        from aiohttp.test_utils import TestClient, TestServer

        app = web.Application()
        app[adapter.COMMAND_MQTT_KEY] = SimpleNamespace(
            print_starts={}, axes_confirmed={"fixture": {"xy"}, "other": {"xy", "z"}}
        )
        self.e.snapshot = lambda: {"ok": True, "printer": {"printer_online": True}}

        async def status(request):
            request["selected_engine"] = self.e
            request["printer_key"] = "fixture"
            return await adapter.status(request)

        app.router.add_get("/status", status)
        async with TestClient(TestServer(app)) as client:
            async with client.get("/status") as response:
                self.assertEqual(
                    (await response.json())["axes_origin_confirmed"], {"xy": True, "z": False}
                )

    async def test_cloud_files_keep_slice_order_and_omit_unusable_mapping(self):
        """Les couleurs suivent l’ordre du fichier et les données illisibles gardent la saisie manuelle."""
        self.e.api.get_user_cloud_files = AsyncMock(
            return_value=[
                SimpleNamespace(
                    id=1,
                    old_filename="multicolore.gcode",
                    size_mb=1,
                    gcode_id=2,
                    _slice_param={
                        "paint_infos": [
                            {"material_type": "PLA", "color": "#A0b1C2", "filament_used": 10},
                            {
                                "material_type": "non référencé",
                                "color": "inconnue",
                                "filament_used": -1,
                            },
                            {"material_type": "PETG", "color": "#ffffff", "filament_used": 12},
                            {"material_type": "PLA", "color": "#000000", "filament_used": True},
                        ]
                    },
                ),
                SimpleNamespace(
                    id=2,
                    old_filename="sans-tranche.gcode",
                    size_mb=1,
                    gcode_id=3,
                    _slice_param={"paint_infos": [{"color": "inconnue"}]},
                ),
            ]
        )
        self.e.api.get_user_cloud_store = AsyncMock(return_value=None)

        result = await cloud_files(self.e, 1)

        self.assertEqual(
            result["files"][0]["details"]["filaments"],
            [
                {"material": "PLA", "color": [160, 177, 194], "grams": 10},
                {"material": "", "color": None, "grams": None},
                {"material": "PETG", "color": [255, 255, 255], "grams": 12},
                {"material": "PLA", "color": [0, 0, 0], "grams": None},
            ],
        )
        self.assertNotIn("filaments", result["files"][1]["details"])

    async def test_snapshot_uses_firmware_box_name_by_id(self):
        """La détection suit le boîtier dans un rapport de micrologiciel dont l’ordre diffère."""
        self.p.id = 7
        self.p.multi_color_box = [SimpleNamespace(box_id=0), SimpleNamespace(box_id=1)]
        self.e.raw_info = {
            "multi_color_box": [{"id": 0}, {"id": 1}],
            "multi_color_box_version": [
                {"box_id": "1", "box_name": "ACE PRO"},
                {"box_id": 0, "box_name": "ACE 2 Pro"},
            ],
        }
        self.assertEqual(
            [box.get("model") for box in self.e.snapshot()["printer"]["boxes"]],
            ["ACE 2 Pro", "ACE Pro"],
        )
        self.e.raw_info["multi_color_box_version"] = [{"box_id": 0, "box_name": "Autre modèle"}]
        self.assertIsNone(self.e.snapshot()["printer"]["boxes"][0].get("model"))

    async def test_snapshot_exposes_raw_box_model_id_without_naming_from_it(self):
        """Le numéro de modèle reçu est relu tel quel ; seul le nom du micrologiciel nomme l’ACE (#512)."""
        self.p.id = 7
        self.p.multi_color_box = [
            SimpleNamespace(box_id=0, _model_id=40002),
            SimpleNamespace(box_id=1, _model_id=40001),
            SimpleNamespace(box_id=2, _model_id=True),
            SimpleNamespace(box_id=3),
        ]
        self.e.raw_info = {
            "multi_color_box": [{"id": 0}, {"id": 1}, {"id": 2}, {"id": 3}],
            "multi_color_box_version": [{"box_id": 0, "box_name": "ACE PRO"}],
        }
        boxes = self.e.snapshot()["printer"]["boxes"]
        self.assertEqual([box["model_id"] for box in boxes], [40002, 40001, None, None])
        # 40002 ne renomme pas un boîtier que le micrologiciel déclare ACE Pro.
        self.assertEqual(boxes[0]["model"], "ACE Pro")
        self.assertNotIn("model", boxes[1])

    async def test_notification_failure_does_not_hide_healthy_printer(self):
        """Une panne du centre de messages ne doit pas rendre le suivi de l’imprimante indisponible."""
        from unittest.mock import Mock, patch

        self.e.account = SimpleNamespace(token=AsyncMock(return_value="fixture-token"))
        self.e.account_token = "fixture-token"
        self.p.update_info_from_api = AsyncMock()
        self.p.id = 1
        self.e.api = SimpleNamespace(printer_info_for_id=AsyncMock(return_value={"data": {}}))
        self.e.mqtt_start = Mock()
        self.e.print_history = AsyncMock(side_effect=ValueError("fixture-only"))
        with patch.object(adapter.asyncio, "sleep", side_effect=asyncio.CancelledError):
            with self.assertRaises(asyncio.CancelledError):
                await self.e.poll()
        self.assertTrue(self.e.ok)
        self.assertIsNone(self.e.error)
        self.assertEqual(self.e.notifications_error, "Messages temporairement indisponibles")
        self.e.print_history.assert_awaited_once_with(1)

    async def test_statistics_use_same_printer_details_without_defaulting_missing_to_zero(self):
        """Un relevé constructeur du bon appareil alimente les statistiques et les capacités ensemble."""
        data = {
            "id": 42,
            "name": "Machine fictive",
            "key": "fixture",
            "machine_type": 20025,
            "model": "Anycubic Kobra S1",
            "img": None,
            "device_status": 1,
            "is_printing": 1,
            "type_function_ids": [],
            "version": None,
        }
        api = SimpleNamespace(
            printer_info_for_id=AsyncMock(return_value={"data": data}),
            get_latest_project=AsyncMock(return_value=None),
        )
        self.e.printer = CloudPrinter(
            api_parent=api,
            id=42,
            machine_type=20025,
            machine_name=data["model"],
            device_status=1,
            ignore_init_errors=True,
        )
        for base, expected in (({"print_count": 68}, 68), ({"print_count": 0}, 0), ({}, None)):
            data["base"] = base
            await self.e.refresh_printer_details()
            self.assertEqual(self.e.snapshot()["printer"]["statistics"]["print_count"], expected)
            self.assertIs(self.e.raw_info, data)
        self.assertEqual(api.printer_info_for_id.await_count, 3)
        data["id"] = 43
        with self.assertRaisesRegex(AnycubicAPIError, "imprimante sélectionnée"):
            await self.e.refresh_printer_details()
        self.assertIsNone(self.e.printer.print_count)

    def test_statistics_keep_unknown_duration_and_numeric_material(self):
        """Une durée illisible reste inconnue, jamais 0 h ; la matière gagne sa valeur en kg (#489)."""
        from datetime import timedelta

        self.p.multi_color_box = []
        for raw, hours in (
            ("120", 2.0),
            ("0", 0.0),
            ("2hour30min", 2.5),
            ("illisible", None),
            ("-60", None),
            ("inf", None),
            (None, None),
        ):
            with self.subTest(raw=raw):
                self.p.total_print_time = raw
                self.p.total_print_time_delta = timedelta()
                self.assertEqual(self.e.snapshot()["printer"]["statistics"]["hours"], hours)
        for material, kg in (("2.4 kg", 2.4), ("850 g", 0.85), ("beaucoup", None), (None, None)):
            with self.subTest(material=material):
                self.p.material_used = material
                statistics = self.e.snapshot()["printer"]["statistics"]
                self.assertEqual(statistics["material_kg"], kg)
                self.assertEqual(statistics["material"], material)

    async def test_lifetime_count_prefers_slicer_statistics_for_the_selected_printer(self):
        """Le compteur cumulé prévaut, y compris zéro, pour la seule machine demandée."""
        self.p.id = 42
        self.p.print_count = 7
        self.p.multi_color_box = []
        self.e.api._fetch_api_resp = fetch = AsyncMock()
        self.e.extras = CloudExtras(self.e)
        for source_id, stats, expected in [
            (42, {"print_count": 68}, 68),
            (42, {"print_count": 0}, 0),
            (43, {"print_count": 68}, 7),
            (42, {"print_count": True}, 7),
            (42, {}, 7),
        ]:
            fetch.return_value = {
                "code": 1,
                "data": {"printer": {"id": source_id, "statistics": stats}},
            }
            await self.e.refresh_lifetime_count()
            self.assertEqual(self.e.snapshot()["printer"]["statistics"]["print_count"], expected)
            self.assertEqual(
                self.e.snapshot()["printer"]["statistics"]["print_count_source"],
                "cloud_summary"
                if source_id == 42 and type(stats.get("print_count")) is int
                else "device_detail",
            )
        self.assertEqual(fetch.call_args.args[0].endpoint, "/v5/printer/home")
        self.assertEqual(fetch.call_args.kwargs["query"], {"printer_id": "42"})
        fetch.side_effect = AnycubicAPIError("Relevé indisponible")
        await self.e.refresh_lifetime_count()
        self.assertEqual(self.e.snapshot()["printer"]["statistics"]["print_count"], 7)

    async def test_status_uses_cached_notifications_without_cloud_request(self):
        """Les lectures fréquentes du statut partagent le cache du relevé cloud habituel."""
        self.e.printer = None
        self.e.api = None
        self.e.notifications.cache = {1: (0, {"items": [], "unread": 0})}
        self.e.print_history = AsyncMock()
        for _ in range(3):
            self.assertEqual(self.e.snapshot()["notifications"], {"items": [], "unread": 0})
        self.e.print_history.assert_not_awaited()

    async def test_session_recovery_restarts_tracking_after_old_thread_exits(self):
        """Vérifie que le suivi redémarre après la fin de son ancien fil."""
        from unittest.mock import Mock

        self.e.api = SimpleNamespace(disconnect_mqtt=Mock())
        self.e.transport.mqtt_thread = Mock()
        self.e.transport.mqtt_thread.is_alive.side_effect = [True, False]
        self.e.transport.mqtt_auth_pending = True
        self.e.mqtt_start = Mock()
        await self.e.restart_mqtt_auth(self.e.api)
        self.e.api.disconnect_mqtt.assert_called_once()
        self.e.mqtt_start.assert_called_once()
        self.assertFalse(self.e.transport.mqtt_auth_pending)

    async def test_session_recovery_does_not_overlap_live_tracking_thread(self):
        """Vérifie que le renouvellement ne crée pas deux fils MQTT simultanés."""
        from unittest.mock import Mock

        self.e.api = SimpleNamespace(disconnect_mqtt=Mock())
        self.e.transport.mqtt_thread = Mock()
        self.e.transport.mqtt_thread.is_alive.return_value = True
        self.e.transport.mqtt_auth_pending = True
        self.e.mqtt_start = Mock()
        await self.e.restart_mqtt_auth(self.e.api)
        self.e.mqtt_start.assert_not_called()
        self.assertTrue(self.e.transport.mqtt_auth_pending)

    async def test_disabled_tracking_stays_disabled_after_session_recovery(self):
        """Vérifie que le renouvellement respecte la désactivation du suivi MQTT."""
        from unittest.mock import Mock

        self.e.api = SimpleNamespace(disconnect_mqtt=Mock())
        self.e.transport.mqtt_enabled = False
        self.e.transport.mqtt_auth_pending = True
        await self.e.restart_mqtt_auth(self.e.api)
        self.assertIsNone(self.e.transport.mqtt_thread)

    async def test_rfid_tag_does_not_prove_brand_or_empty_spool(self):
        """Vérifie que le marquage RFID reste utilisable sans supposer de marque ou de mesure."""
        self.e.printer = SimpleNamespace(
            multi_color_box=[SimpleNamespace(box_id=0, loaded_slot=0)],
            primary_multi_color_box_spool_info_object=[{"local_slot": 1}, {"local_slot": 2}],
        )
        self.e.api = None
        self.e.raw_info = {
            "multi_color_box": {
                "slots": [
                    {
                        "edit_status": 0,
                        "consumables_percent": 0,
                        "sku": "private-product-reference",
                    },
                    {"edit_status": 1, "consumables_percent": 0},
                ]
            }
        }
        data = self.e.snapshot()["printer"]["boxes"][0]
        self.assertEqual(data["loaded_slot"], 0)
        self.assertTrue(data["spools"][0]["rfid"])
        self.assertNotIn("brand", data["spools"][0])
        self.assertIsNone(data["spools"][0]["remaining_percent"])
        self.assertFalse(data["spools"][1]["rfid"])
        self.assertNotIn("sku", str(data))

    async def test_ace_relay_normalizes_cloud_flags_without_guessing_unknown_state(self):
        """Les indicateurs numériques du Cloud doivent parvenir au navigateur comme booléens."""
        box = SimpleNamespace(box_id=0)
        self.e.printer = SimpleNamespace(multi_color_box=[box])
        for value, expected in ((0, False), (1, True), (None, None), (2, None)):
            with self.subTest(value=value):
                box.auto_feed = value
                relay = self.e.snapshot()["printer"]["boxes"][0]["auto_feed"]
                self.assertIs(relay, expected)

    async def test_rfid_product_profile_uses_current_slot_and_public_sku(self):
        """Expose uniquement le SKU public exact d’une bobine RFID chargée."""
        slots = [
            SimpleNamespace(index=0, sku="AHLSMW-101", rfid=True, spool_loaded=True),
            SimpleNamespace(index=1, sku="AHLSMW-101", rfid=False, spool_loaded=True),
            SimpleNamespace(index=2, sku="UNKNOWN", rfid=True, spool_loaded=True),
            SimpleNamespace(index=3, sku="AHLSBR-101", rfid=True, spool_loaded=False),
        ]
        self.e.printer = SimpleNamespace(
            multi_color_box=[SimpleNamespace(box_id=0, loaded_slot=0, slots=slots)],
            primary_multi_color_box_spool_info_object=[
                {"local_slot": index, "material_type": "PLA Marble"} for index in range(1, 5)
            ],
        )
        self.e.api = None
        spools = self.e.snapshot()["printer"]["boxes"][0]["spools"]
        self.assertEqual(spools[0]["filament_profile"], "PLA Marble")
        self.assertEqual(spools[0]["filament_sku"], "AHLSMW-101")
        for spool in spools[1:]:
            self.assertNotIn("filament_profile", spool)
            self.assertNotIn("filament_sku", spool)
        for sku in ("UNKNOWN", "AHLSBR-101"):
            self.assertNotIn(sku, str(spools))
        for sku, profile in (
            ("AHFGBL-101", "PLA Glow"),
            ("AHPLBK-107", "PLA Basic"),
            ("AHPLBR-107", "PLA Basic"),
            ("HFGBL-105", "PLA Glow"),
        ):
            with self.subTest(sku=sku):
                slots[0].sku = sku
                updated = self.e.snapshot()["printer"]["boxes"][0]["spools"]
                self.assertEqual(updated[0]["filament_profile"], profile)
                self.assertEqual(updated[0]["filament_sku"], sku)
                self.assertNotIn(sku, str(updated[1:]))
        for sku in ("UNKNOWN", "private-product-reference"):
            with self.subTest(sku=sku):
                slots[0].sku = sku
                snapshot = self.e.snapshot()
                spool = snapshot["printer"]["boxes"][0]["spools"][0]
                self.assertNotIn("filament_profile", spool)
                self.assertNotIn("filament_sku", spool)
                self.assertNotIn(sku, str(snapshot))

    async def test_ace2_manual_values_are_unknown_and_qualified_zero_is_preserved(self):
        """La génération identifiée qualifie les valeurs firmware sans inventer marque ni masse."""
        self.e.printer = SimpleNamespace(
            multi_color_box=[SimpleNamespace(box_id=0)],
            primary_multi_color_box_spool_info_object=[{"local_slot": i + 1} for i in range(3)],
        )
        self.e.raw_info = {
            "multi_color_box_version": [{"box_id": 0, "box_name": "ACE 2 Pro"}],
            "multi_color_box": [
                {
                    "id": 0,
                    "slots": [
                        {"status": 5, "edit_status": 1, "consumables_percent": 100},
                        {"status": 5, "edit_status": 0, "consumables_percent": 0},
                        {"status": 5, "edit_status": 0, "consumables_percent": 45},
                    ],
                }
            ],
        }
        slots = self.e.snapshot()["printer"]["boxes"][0]["spools"]
        self.assertEqual([s["remaining_percent"] for s in slots], [None, 0, 45])
        self.assertEqual([s["remaining_percent_frozen"] for s in slots], [False] * 3)

    async def test_ace_remaining_is_marked_as_dating_from_print_start(self):
        """Pendant une tâche, le cloud garde le reste du début (#502) ; une valeur absente n’est pas marquée."""
        self.e.printer = SimpleNamespace(
            multi_color_box=[SimpleNamespace(box_id=0)],
            primary_multi_color_box_spool_info_object=[{"local_slot": i + 1} for i in range(2)],
        )
        self.e.raw_info = {
            "multi_color_box_version": [{"box_id": 0, "box_name": "ACE 2 Pro"}],
            "multi_color_box": [
                {
                    "id": 0,
                    "slots": [
                        {"status": 5, "edit_status": 0, "consumables_percent": 45},
                        {"status": 5, "edit_status": 1, "consumables_percent": 100},
                    ],
                }
            ],
        }
        for state, expected in (
            ("printing", [True, False]),
            ("paused", [True, False]),
            ("finished", [False, False]),
            ("preheating", [False, False]),
        ):
            with self.subTest(state=state):
                self.e.printer.latest_project_print_status = state
                slots = self.e.snapshot()["printer"]["boxes"][0]["spools"]
                self.assertEqual([s["remaining_percent_frozen"] for s in slots], expected)

    async def test_s1_ace_slots_stay_aligned_with_reversed_reports_and_empty_middle(self):
        """Le numéro du boîtier et le logement physique survivent aux lacunes du relevé."""
        self.p.multi_color_box = [
            SimpleNamespace(box_id=0, loaded_slot=None),
            SimpleNamespace(box_id=1, loaded_slot=3),
        ]
        self.p.primary_multi_color_box_spool_info_object = [{"local_slot": i} for i in (1, 2, 3, 4)]
        self.p.secondary_multi_color_box_spool_info_object = [
            {"local_slot": i} for i in (1, 2, 3, 4)
        ]
        self.e.raw_info = {
            "multi_color_box_version": [
                {"box_id": 1, "box_name": "ACE 2 Pro"},
                {"box_id": 0, "box_name": "ACE 2 Pro"},
            ],
            "multi_color_box": [
                {
                    "id": 1,
                    "slots": [
                        {"status": 5, "edit_status": 0, "consumables_percent": 0},
                        {"status": 4, "edit_status": 2, "consumables_percent": 0},
                        {"status": 5, "edit_status": 0, "consumables_percent": 68},
                        {"status": 5, "edit_status": 1, "consumables_percent": 100},
                    ],
                },
                {
                    "id": 0,
                    "slots": [
                        {"status": 5, "edit_status": 0, "consumables_percent": 35},
                        None,
                        {"status": 5, "edit_status": 0},
                        {"status": 4, "edit_status": 2},
                    ],
                },
            ],
        }

        first, second = self.e.snapshot()["printer"]["boxes"]
        self.assertEqual([first["box_id"], second["box_id"]], [0, 1])
        self.assertEqual(second["loaded_slot"], 3)
        for box, values, rfid in (
            (first, [35, None, None, None], [True, None, True, None]),
            (second, [0, None, 68, None], [True, None, True, False]),
        ):
            with self.subTest(box=box["box_id"]):
                slots = box["spools"]
                self.assertEqual([slot["local_slot"] for slot in slots], [1, 2, 3, 4])
                self.assertEqual([slot.get("remaining_percent") for slot in slots], values)
                self.assertEqual([slot.get("rfid") for slot in slots], rfid)
                self.assertTrue(all("brand" not in slot for slot in slots))

    async def test_kobra_x_rack_never_supplies_ace_readings(self):
        """L’ACE ne reçoit ni le support interne ni les mesures d’un autre boîtier."""
        rack = SimpleNamespace(box_id=-1)
        self.p.multi_color_box = [rack, SimpleNamespace(box_id=0), SimpleNamespace(box_id=1)]
        self.p.kobra_x_internal_material_rack = rack
        self.p.material_rack_spool_info_object = [{"local_slot": 1, "source": "internal"}]
        self.p.primary_multi_color_box_spool_info_object = [{"local_slot": 1}]
        self.p.secondary_multi_color_box_spool_info_object = [{"local_slot": 1}]
        self.e.raw_info = {
            "multi_color_box": [
                {"id": 1, "slots": [{"edit_status": 1, "consumables_percent": 25}]},
                {"id": -1, "slots": [{"edit_status": 0, "consumables_percent": 99}]},
                {"id": 0, "slots": [{"edit_status": 0, "consumables_percent": 45}]},
            ],
        }
        data = self.e.snapshot()["printer"]
        self.assertEqual(data["material_rack"][0]["source"], "internal")
        self.assertEqual([box["box_id"] for box in data["boxes"]], [0, 1])
        spools = [box["spools"][0] for box in data["boxes"]]
        self.assertEqual([spool["remaining_percent"] for spool in spools], [45, 25])
        self.assertEqual([spool["rfid"] for spool in spools], [True, False])

    async def test_pause_uses_upstream(self):
        """Vérifie que la pause passe par la méthode de la bibliothèque constructeur."""
        self.p.id = 1
        self.p.latest_project = SimpleNamespace(id=10)
        self.p.printer_online = True
        self.p.latest_project_print_is_paused = False
        self.p.update_info_from_api = AsyncMock()
        self.p.pause_print = AsyncMock(return_value="accepted")
        await self.e.action("pause", {"project_key": self.e.command_project_key()})
        self.p.pause_print.assert_awaited_once_with(project=self.p.latest_project)

    async def test_no_project_does_not_send(self):
        """Vérifie que aucune commande d’impression ne part sans projet actif."""
        self.p.latest_project = None
        self.p.pause_print = AsyncMock()
        with self.assertRaises(ValueError):
            await self.e.action("pause", {})
        self.p.pause_print.assert_not_called()

    async def test_black_spool_color_is_preserved(self):
        """Vérifie que une couleur noire n’est pas interprétée comme une donnée manquante."""
        self.p.multi_color_box_set_slot = AsyncMock(return_value="accepted")
        await self.e.action("slot", {"color": "#000000", "material": "PLA", "slot": 3})
        args = self.p.multi_color_box_set_slot.call_args
        self.assertEqual(args.args, (2,))
        self.assertEqual(args.kwargs["slot_color"].red, 0)

    async def test_rfid_slot_cannot_be_changed_directly(self):
        """Un envoi direct ne contourne pas le verrou d’un emplacement reconnu par l’ACE."""
        self.p.multi_color_box_set_slot = AsyncMock()
        self.p.multi_color_box = [
            SimpleNamespace(box_id=0, slots=[SimpleNamespace(index=2, rfid=True)])
        ]
        with self.assertRaisesRegex(ValueError, "RFID"):
            await self.e.action("slot", {"color": "#000000", "material": "PLA", "slot": 3})
        self.p.multi_color_box_set_slot.assert_not_called()

    async def test_mapping_order_preserved(self):
        """Vérifie que la correspondance des bobines conserve l’ordre des matériaux."""
        self.assertEqual(self.e.slots({"slots": [3, 1, 4]}), [2, 0, 3])

    async def test_file_path_rejects_traversal(self):
        """Vérifie que les chemins ne peuvent pas sortir du dossier par traversée."""
        with self.assertRaises(ValueError):
            filepath("/../media")

    async def test_integer_rejects_fractional_and_non_finite_values(self):
        """Les valeurs non entières ne doivent jamais être arrondies avant un envoi."""
        for value in (True, 1.5, float("inf"), float("nan"), None):
            with self.subTest(value=value), self.assertRaises(ValueError):
                integer(value, 0, 10)
        self.assertEqual(integer("2", 0, 10), 2)
        self.assertEqual(integer(2.0, 0, 10), 2)

    async def test_cloud_print_rejects_unknown_handle(self):
        """Vérifie que une référence cloud inconnue ne permet pas d’imprimer."""
        with self.assertRaises(ValueError):
            await self.e.action("print-cloud", {"handle": "unknown"})

    async def test_out_of_range_temperature_does_not_send(self):
        """Vérifie que une température hors limites est refusée avant envoi."""
        self.e.api._send_order_change_print_settings = AsyncMock()
        with self.assertRaises(ValueError):
            await self.e.action("settings", {"target_nozzle_temp": 500})
        self.e.api._send_order_change_print_settings.assert_not_called()

    async def test_busy_printer_does_not_flash(self):
        """Vérifie que une machine occupée ne reçoit pas de demande de mise à jour."""
        self.p.is_available = False
        self.p.update_printer_firmware = AsyncMock()
        with self.assertRaises(ValueError):
            await self.e.action("firmware", {})
        self.p.update_printer_firmware.assert_not_called()

    async def test_s1_factory_folder_is_verified_before_root_entry(self):
        """Vérifie que le dossier usine S1 est consulté avant d’ajouter son entrée à la racine."""
        from anycubic.printer import CloudPrinter

        e = adapter.Engine()
        calls = []

        async def listing(printer, file_path):
            """Simule les réponses de dossiers pour vérifier les chemins envoyés au firmware."""
            calls.append(file_path)
            mid = "reply" + str(len(calls))
            records = (
                [{"filename": "factory.gcode", "timestamp": 0, "size": 10, "is_dir": False}]
                if file_path == "test_model"
                else []
            )
            e.mqtt_replies.receive(
                {
                    "type": "file",
                    "action": "listLocal",
                    "msgid": mid,
                    "state": "done",
                    "data": {"records": records},
                }
            )
            return mid

        e.api = SimpleNamespace(
            _mqtt_client=SimpleNamespace(is_connected=lambda: True),
            _send_order_list_local_files=listing,
        )
        e.printer = CloudPrinter(
            api_parent=e.api,
            machine_type=20025,
            machine_name="Anycubic Kobra S1",
            id=1,
            ignore_init_errors=True,
        )
        result = await e.read_files("local", "/")
        self.assertEqual(calls, ["/", "test_model"])
        self.assertEqual(result["files"][0]["name"], "test_model")
        self.assertTrue(result["files"][0]["is_dir"])

    async def test_s1_subfolder_uses_relative_wire_path(self):
        """Vérifie que le protocole S1 reçoit un chemin de sous-dossier relatif."""
        from anycubic.printer import CloudPrinter

        e = adapter.Engine()
        calls = []

        async def listing(printer, file_path):
            """Simule les réponses de dossiers pour vérifier les chemins envoyés au firmware."""
            calls.append(file_path)
            e.mqtt_replies.receive(
                {
                    "type": "file",
                    "action": "listLocal",
                    "msgid": "reply",
                    "state": "done",
                    "data": {
                        "records": [
                            {"filename": "a.gcode", "timestamp": 0, "size": 10, "is_dir": False}
                        ]
                    },
                }
            )
            return "reply"

        e.api = SimpleNamespace(
            _mqtt_client=SimpleNamespace(is_connected=lambda: True),
            _send_order_list_local_files=listing,
        )
        e.printer = CloudPrinter(
            api_parent=e.api,
            machine_type=20025,
            machine_name="Anycubic Kobra S1",
            id=1,
            ignore_init_errors=True,
        )
        result = await e.read_files("local", "/test_model")
        self.assertEqual(calls, ["test_model"])
        self.assertEqual(result["files"][0]["path"], "/test_model")

    async def test_factory_thumbnail_uses_native_cloud_query_and_nested_image(self):
        """Vérifie que l’aperçu usine utilise la consultation native et accepte une image imbriquée."""
        import base64

        self.p.id = 42
        encoded = base64.b64encode(b"\x89PNG\r\n\x1a\nthumbnail").decode()

        async def send(order):
            """Simule le transport pour contrôler la corrélation ou le nombre de demandes envoyées."""
            payload = order.order_request_data
            self.assertEqual(payload["order_id"], 1239)
            self.assertEqual(
                payload["data"],
                {"root": "local", "filename": "test_model/benchy.gcode", "plate_index": 0},
            )
            self.e.mqtt_replies.receive(
                {
                    "type": "file",
                    "action": "fileDetails",
                    "msgid": "preview",
                    "state": "done",
                    "data": {"file_details": {"thumbnail": encoded, "png_image": ""}},
                }
            )
            return "preview"

        self.e.api._send_anycubic_order = send
        image = await self.e.local_preview("local", "benchy.gcode", "/test_model")
        self.assertEqual(image, "data:image/png;base64," + encoded)
        self.e.api._send_anycubic_order = AsyncMock(side_effect=AssertionError("cache expected"))
        self.assertEqual(await self.e.local_preview("local", "benchy.gcode", "/test_model"), image)

    async def test_history_removes_private_fields_and_translates(self):
        """Vérifie que le journal filtre les identifiants privés et traduit les libellés."""
        entry = history_entry(
            {
                "id": 99,
                "user_id": "private",
                "from_id": "private",
                "content": "private",
                "project_name": "model.gcode",
                "print_status": 2,
                "read": 0,
                "create_time": 1793308171,
            }
        )
        self.assertEqual(entry["result"], "Impression terminée")
        self.assertTrue(entry["unread"])
        self.assertNotIn("user_id", entry)
        self.assertNotIn("content", entry)

    async def test_history_does_not_label_interruption_as_success(self):
        """Vérifie que une interruption n’est pas présentée comme une impression réussie."""
        entry = history_entry({"print_status": 3, "read": 1})
        self.assertEqual(entry["kind"], "interrupted")
        self.assertEqual(entry["result"], "Impression arrêtée")
        self.assertFalse(entry["unread"])

    async def test_temperature_history_bounds_missing_values_and_duplicates(self):
        """Vérifie que l’historique filtre les températures invalides et les doublons."""
        import tempfile

        with tempfile.TemporaryDirectory() as tmp:
            h = adapter.TemperatureHistory(pathlib.Path(tmp) / "temperatures.json")
            now = int(time.time())
            self.assertTrue(h.add(now, {"nozzle": 215, "bed": 55, "ace": None}))
            self.assertFalse(h.add(now, {"nozzle": 216}))
            self.assertFalse(h.add(now + 1, {"nozzle": float("nan"), "bed": 999}))
            self.assertIsNone(h.rows[0]["ace"])
            self.assertEqual(len(h.rows), 1)
            h.save()
            loaded = adapter.TemperatureHistory(h.path)
            self.assertEqual(list(loaded.rows), list(h.rows))

    async def test_history_keeps_ace_zero_and_missing_separate_after_reload(self):
        """Les fichiers de relevés distinguent un zéro confirmé d’un capteur absent."""
        import tempfile

        with tempfile.TemporaryDirectory() as tmp:
            history = adapter.TemperatureHistory(pathlib.Path(tmp) / "temperatures.json")
            now = int(time.time())
            boxes = [
                {
                    "box_id": 0,
                    "humidity": 0,
                    "spools": [{"local_slot": 1, "remaining_percent": 0, "material_type": "PLA"}],
                },
                {"box_id": 1, "humidity": 101},
            ]
            self.assertTrue(history.add(now, {"ace_boxes": adapter.ace_readings(boxes)}))
            history.save()
            row = adapter.TemperatureHistory(history.path).recent(at=now)[0]["ace_boxes"]
            self.assertEqual(row["0"]["humidity"], 0)
            self.assertEqual(row["0"]["slots"]["1"]["remaining"], 0)
            self.assertIsNone(row["1"]["humidity"])
            self.assertEqual(row["1"]["slots"], {})

    async def test_temperature_history_keeps_only_last_day(self):
        """Vérifie que la rétention des températures reste limitée à vingt-quatre heures."""
        import tempfile

        with tempfile.TemporaryDirectory() as tmp:
            h = adapter.TemperatureHistory(pathlib.Path(tmp) / "temperatures.json")
            h.add(1000, {"nozzle": 20})
            h.add(100000, {"nozzle": 200})
            self.assertEqual(len(h.rows), 1)
            self.assertEqual(h.recent(1, 100001)[0]["nozzle"], 200)

    async def test_history_read_uses_known_key_and_clears_cache(self):
        """Vérifie que la lecture utilise une clé connue puis invalide le cache."""
        self.e.notifications.keys = {"a" * 20: 42}
        self.e.notifications.cache = {1: "cached"}
        self.e.api._fetch_api_resp = AsyncMock(return_value={"code": 1})
        await self.e.mark_history_read("a" * 20)
        self.assertEqual(self.e.api._fetch_api_resp.call_args.kwargs["params"], {"id": 42})
        self.assertEqual(self.e.notifications.cache, {})

    async def test_history_read_unknown_key_does_not_send(self):
        """Vérifie que une clé de notification inconnue ne déclenche aucune requête."""
        self.e.api._fetch_api_resp = AsyncMock()
        with self.assertRaises(ValueError):
            await self.e.mark_history_read("unknown")
        self.e.api._fetch_api_resp.assert_not_called()

    async def test_history_bulk_read_uses_native_endpoint(self):
        """Vérifie que la lecture de toutes les notifications utilise le point d’accès natif."""
        self.e.api._fetch_api_resp = AsyncMock(return_value={"code": 1})
        result = await self.e.mark_history_read(all_items=True)
        self.assertTrue(result["ok"])
        self.assertEqual(self.e.api._fetch_api_resp.call_args.kwargs["params"], {})

    async def test_busy_axis_command_is_never_sent(self):
        """Vérifie que une machine occupée ne reçoit aucun mouvement d’axe."""
        self.p.is_available = False
        self.e.api._send_anycubic_order = AsyncMock()
        with self.assertRaises(ValueError):
            await self.e.action("axis", {"axis": 1, "direction": 1, "distance": 1})
        self.e.api._send_anycubic_order.assert_not_called()

    async def test_axis_payload_rejects_unbounded_motion(self):
        """Vérifie que le contrôle des axes refuse les mouvements non bornés."""
        self.assertEqual(axis_payload(3, 2, 0), {"axis": 3, "move_type": 2, "distance": 0})
        with self.assertRaises(ValueError):
            axis_payload(1, 1, 1000)
        with self.assertRaises(ValueError):
            axis_payload(5, 1, 50)

    async def test_missing_ai_status_has_no_previous_flags(self):
        """Une réponse partielle autorise le réglage sans erreur de conversion."""
        data = {"spaghetti": True, "foreign": False}
        for previous in ({}, {"status": None}):
            self.assertEqual(ai_payload(data, previous)["ai_settings"]["status"], 1)
        with self.assertRaisesRegex(ValueError, "État IA précédent invalide"):
            ai_payload(data, {"status": "fixture-malformed"})

    async def test_history_delete_without_cloud_rejects_before_mutation(self):
        """Une suppression hors connexion ne doit pas être présentée comme un résultat incertain."""
        from unittest.mock import patch

        self.e.api = None
        self.e.delete_history = AsyncMock()
        req = SimpleNamespace(headers={}, json=AsyncMock(return_value={"all": True}))
        with patch.object(adapter, "engine", self.e):
            with self.assertRaisesRegex(ValueError, "Connexion en cours"):
                await adapter.history_delete(req)
        self.e.delete_history.assert_not_awaited()

    async def test_ai_payload_preserves_unrelated_flags(self):
        """Vérifie que les réglages IA conservent les bits non concernés."""
        result = ai_payload(
            {
                "spaghetti": True,
                "foreign": False,
                "spaghetti_level": 2,
                "foreign_level": 1,
                "pause": True,
            },
            {"status": 4, "sensitivity_level": [1, 1, 2], "notice_type": [0, 0, 1]},
        )["ai_settings"]
        self.assertEqual(result["status"], 5)
        self.assertEqual(result["notice_type"], [0, 1, 1])
        self.assertEqual(result["sensitivity_level"], [0, 2, 2])

    async def test_delete_history_unknown_key_never_sends(self):
        """Vérifie que une clé inconnue ne permet pas d’effacer une notification."""
        self.e.api._fetch_api_resp = AsyncMock()
        with self.assertRaises(ValueError):
            await self.e.delete_history("missing")
        self.e.api._fetch_api_resp.assert_not_called()

    async def test_delete_history_uses_only_selected_notification(self):
        """Vérifie que l’effacement vise uniquement la notification sélectionnée."""
        self.e.notifications.keys = {"a" * 20: 42}
        self.e.api._fetch_api_resp = AsyncMock(return_value={"code": 1})
        await self.e.delete_history("a" * 20)
        self.assertEqual(self.e.api._fetch_api_resp.call_args.kwargs["params"], {"ids": [42]})

    async def test_empty_bulk_delete_never_sends_empty_ids(self):
        """Vérifie que un journal vide ne déclenche pas d’effacement global involontaire."""
        self.e.api._fetch_api_resp = AsyncMock(return_value={"code": 1, "data": []})
        await self.e.delete_history(all_items=True)
        self.assertEqual(self.e.api._fetch_api_resp.await_count, 1)

    async def test_task_details_exposes_only_file_parameters(self):
        """Vérifie que seuls les paramètres de fichier autorisés sont exposés."""
        project = SimpleNamespace(
            _slice_param={"layer_height": 0.2, "user_id": "private", "token": "private"},
            _slice_result={"size_x": 73.9, "filament used [g]": [32.06]},
        )
        info = adapter.task_details(project)
        self.assertEqual(info["material_grams"], 32.06)
        self.assertEqual(info["parameters"], {"layer_height": 0.2})

    async def test_task_details_hides_invalid_or_partial_filament_totals(self):
        """Un total n’est affiché que si toutes les masses de filament sont plausibles."""
        for weights in ([10, -1], [10, None], [100_001], [80_000, 30_000], [True]):
            with self.subTest(weights=weights):
                project = SimpleNamespace(_slice_result={"filament used [g]": weights})
                self.assertIsNone(adapter.task_details(project)["material_grams"])
        project = SimpleNamespace(_slice_result={"filament used [g]": [0, 0]})
        self.assertEqual(adapter.task_details(project)["material_grams"], 0)

    async def test_busy_ai_query_does_not_send(self):
        """Vérifie que une consultation IA n’est pas envoyée pendant une opération machine."""
        self.p.is_available = False
        self.e.cloud_query = AsyncMock()
        with self.assertRaises(ValueError):
            await self.e.ai_settings()
        self.e.cloud_query.assert_not_called()

    async def test_query_refreshes_cloud_without_device_orders(self):
        """Vérifie que l’actualisation HTTP n’envoie pas de commande physique."""
        self.p.id = 42
        self.p.update_info_from_api = AsyncMock(return_value={"base": {"print_count": 68}})
        self.e.api.printer_info_for_id = AsyncMock()
        self.p.query_printer_options = AsyncMock()
        await self.e.action("query", {})
        self.p.update_info_from_api.assert_awaited_once_with(include_details=True)
        self.e.api.printer_info_for_id.assert_not_called()
        self.assertEqual(self.e.raw_info["base"]["print_count"], 68)
        self.p.query_printer_options.assert_not_called()


class FirmwareGuards(unittest.IsolatedAsyncioTestCase):
    """Vérifications des conditions préalables aux mises à jour ACE."""

    async def test_ace_without_vendor_update_never_sends(self):
        """Vérifie que aucune mise à jour ACE ne part sans proposition constructeur."""
        p = SimpleNamespace(
            connected_ace_units=1,
            is_available=True,
            multi_color_box_fw_version=[
                SimpleNamespace(
                    update_available=False, firmware_version="1.1.36", available_version="1.1.36"
                )
            ],
            update_printer_multi_color_box_firmware=AsyncMock(),
        )
        engine = adapter.Engine()
        engine.printer = p
        engine.api = SimpleNamespace()
        with self.assertRaisesRegex(ValueError, "Aucune mise à jour"):
            await engine.action("ace-firmware", {"box": 0})
        p.update_printer_multi_color_box_firmware.assert_not_called()

    async def test_partial_report_disables_both_cached_update_offers(self):
        """Une ancienne proposition du constructeur disparaît aussi côté commande."""
        offer = SimpleNamespace(update_available=True)
        printer = SimpleNamespace(
            connected_ace_units=1,
            is_available=True,
            fw_version=offer,
            multi_color_box_fw_version=[offer],
            update_printer_firmware=AsyncMock(),
            update_printer_multi_color_box_firmware=AsyncMock(),
        )
        engine = adapter.Engine()
        engine.printer, engine.api = printer, SimpleNamespace()
        engine.raw_info = {"version": None, "multi_color_box_version": [{"need_update": 1}]}
        for action in ("firmware", "ace-firmware"):
            with self.assertRaisesRegex(ValueError, "Aucune mise à jour"):
                await engine.action(action, {"box": 0})
        printer.update_printer_firmware.assert_not_called()
        printer.update_printer_multi_color_box_firmware.assert_not_called()

    async def test_offered_ace_update_targets_selected_box(self):
        """Vérifie que la mise à jour ACE vise le boîtier sélectionné."""
        p = SimpleNamespace(
            connected_ace_units=2,
            is_available=True,
            multi_color_box_fw_version=[
                SimpleNamespace(update_available=False),
                SimpleNamespace(update_available=True),
            ],
            update_printer_multi_color_box_firmware=AsyncMock(return_value="1.2"),
        )
        engine = adapter.Engine()
        engine.printer = p
        engine.api = SimpleNamespace()
        await engine.action("ace-firmware", {"box": 1})
        p.update_printer_multi_color_box_firmware.assert_awaited_once_with(box_id=1)

    async def test_missing_ace_version_never_sends(self):
        """Vérifie que une version ACE inconnue bloque la demande de mise à jour."""
        p = SimpleNamespace(
            connected_ace_units=1,
            is_available=True,
            multi_color_box_fw_version=[],
            update_printer_multi_color_box_firmware=AsyncMock(),
        )
        engine = adapter.Engine()
        engine.printer = p
        engine.api = SimpleNamespace()
        with self.assertRaisesRegex(ValueError, "non reçue"):
            await engine.action("ace-firmware", {"box": 0})
        p.update_printer_multi_color_box_firmware.assert_not_called()


class AiReadProtocol(unittest.IsolatedAsyncioTestCase):
    """Vérifications de l’enveloppe native des consultations IA."""

    async def test_ai_read_uses_vendor_query_payload_without_project_or_data(self):
        """Vérifie que la consultation IA conserve l’enveloppe native sans projet ni données."""
        engine = adapter.Engine()
        engine.printer = SimpleNamespace(
            id=7, key="printer-key", is_available=True, latest_project_print_in_progress=False
        )

        async def send(request):
            """Simule le transport pour contrôler la corrélation ou le nombre de demandes envoyées."""
            self.assertEqual(request.order_request_data, {"order_id": 1242, "printer_id": 7})
            engine.receive_ai_reply(
                "anycubic/anycubicCloud/v1/printer/public/model/printer-key/aiSettings/report",
                {
                    "type": "aiSettings",
                    "action": "query",
                    "state": "done",
                    "msgid": "device-generated-id",
                    "data": {
                        "ai_settings": {
                            "status": 3,
                            "sensitivity_level": [1, 2, 0],
                            "notice_type": [0, 2, 0],
                        }
                    },
                },
            )
            return "different-cloud-id"

        engine.api = SimpleNamespace(_send_anycubic_order=send)
        result = await engine.ai_settings()
        self.assertEqual(result["status"], 3)

    async def test_rejected_read_does_not_wait_for_nonexistent_message(self):
        """Vérifie que un refus de consultation n’attend pas une réponse MQTT inexistante."""
        engine = adapter.Engine()
        engine.printer = SimpleNamespace(id=7)
        engine.api = SimpleNamespace(_send_anycubic_order=AsyncMock(return_value=None))
        with self.assertRaisesRegex(ValueError, "pas été acceptée"):
            await engine.cloud_query(1242)


class AiReplyGuards(unittest.IsolatedAsyncioTestCase):
    """Vérifications de la corrélation des réponses IA avec la machine et la demande courantes."""

    async def test_only_current_printer_and_active_query_can_supply_settings(self):
        """Vérifie que seule une réponse IA de la machine et de la demande courantes est acceptée."""
        import time

        e = adapter.Engine()
        e.printer = SimpleNamespace(key="ours")
        payload = {
            "type": "aiSettings",
            "action": "query",
            "state": "done",
            "data": {"ai_settings": {"status": 3}},
        }
        e.receive_ai_reply("a/b/c/d/e/f/ours/report", payload)
        self.assertIsNone(e.ai_query_waiter)
        e.ai_query_waiter = asyncio.get_running_loop().create_future()
        e.ai_query_started = time.monotonic()
        e.receive_ai_reply("a/b/c/d/e/f/other/report", payload)
        await asyncio.sleep(0)
        self.assertFalse(e.ai_query_waiter.done())

        e.receive_ai_reply("a/b/c/d/e/f/ours/report", {**payload, "action": "set"})
        await asyncio.sleep(0)
        self.assertFalse(e.ai_query_waiter.done())
        e.receive_ai_reply("a/b/c/d/e/f/ours/report", payload)
        self.assertEqual((await asyncio.wait_for(e.ai_query_waiter, 1))["ai_settings"]["status"], 3)

    async def test_old_query_does_not_accept_unsolicited_report(self):
        """Vérifie que une consultation expirée ne consomme pas un rapport spontané."""
        import time

        e = adapter.Engine()
        e.printer = SimpleNamespace(key="ours")
        e.ai_query_waiter = asyncio.get_running_loop().create_future()
        e.ai_query_started = time.monotonic() - 31
        e.receive_ai_reply(
            "a/b/c/d/e/f/ours/report",
            {
                "type": "aiSettings",
                "action": "query",
                "state": "done",
                "data": {"ai_settings": {"status": 3}},
            },
        )
        await asyncio.sleep(0)
        self.assertFalse(e.ai_query_waiter.done())


class MQTTReplyTests(unittest.IsolatedAsyncioTestCase):
    """Contrôle l’isolation et la libération des consultations, sans fil MQTT réel."""

    async def test_wrong_target_timeout_and_cancellation_leave_no_waiter(self):
        """Les retours d’une autre cible ou d’une autre action ne satisfont pas la consultation."""
        first, second = MQTTReplies(), MQTTReplies()
        second.loop = asyncio.get_running_loop()
        payload = {"type": "file", "action": "listLocal", "msgid": "fixture"}

        async def send():
            second.receive(payload)
            first.receive({**payload, "action": "listUdisk"})
            await asyncio.sleep(0)
            return "fixture"

        with self.assertRaisesRegex(ValueError, "n’a pas confirmé"):
            await first.ask("file", "listLocal", send, 0.01)
        self.assertFalse(first.pending or first.early or second.pending or second.early)

        task = asyncio.create_task(first.ask("file", "listLocal", send, 10))
        async with asyncio.timeout(1):
            while not first.pending:
                await asyncio.sleep(0)
        task.cancel()
        with self.assertRaises(asyncio.CancelledError):
            await task
        first.receive(payload)
        await asyncio.sleep(0)
        self.assertFalse(first.pending or first.early)


if __name__ == "__main__":
    unittest.main()
