"""Vérifie la rétention du journal et le filtrage des données hors transport Anycubic."""

import json
import asyncio
import ipaddress
import tempfile
import time
import unittest
from pathlib import Path
from atelier.command_journal import CommandJournal, make_entry
from atelier.web_host import TRUSTED_PROXIES_KEY, client_address, rate_limit_client


class CommandJournalTests(unittest.TestCase):
    """Construit des traces fictives pour tester les limites du fichier persistant."""

    def test_journal_keeps_real_ipv6_address_with_and_without_trusted_proxy(self):
        """Le journal garde l’hôte IPv6 tandis que le quota peut regrouper son /64."""
        address = "2001:db8:42::7"
        for remote, trusted, headers in (
            (address, (), {}),
            (
                "127.0.0.1",
                ("127.0.0.0/8",),
                {"X-Forwarded-For": address},
            ),
        ):
            request = type(
                "RequestFixture",
                (),
                {
                    "remote": remote,
                    "app": {TRUSTED_PROXIES_KEY: tuple(map(ipaddress.ip_network, trusted))},
                    "headers": headers,
                },
            )()
            entry = make_entry(
                "pause", "fixture-ipv6", "printer", None, None, client_address(request), {}
            )
            self.assertEqual(entry["client"], address)
            self.assertEqual(rate_limit_client(request), "2001:db8:42::/64")

    def test_rotates_by_age_and_size(self):
        """Les entrées trop anciennes ou trop volumineuses cèdent la place à la dernière."""
        with tempfile.TemporaryDirectory() as directory:
            path = Path(directory) / "journal.jsonl"
            journal = CommandJournal(path, max_bytes=550, max_age=60)
            row = make_entry(
                "print-local",
                "fixture-request-old",
                "printer-test",
                "Imprimante",
                b"test",
                "127.0.0.1",
                {},
            )
            old_id = row["request_id"]
            row["time"] = time.time() - 61
            path.write_text(json.dumps(row) + "\n")
            for index in range(10):
                row = make_entry(
                    "print-local",
                    f"fixture-request-{index}",
                    "printer-test",
                    "Imprimante",
                    b"test",
                    "127.0.0.1",
                    {"name": f"Pièce {index}.gcode"},
                )
                journal.record(row)
            rows = journal.rows()
            self.assertLessEqual(path.stat().st_size, 550)
            self.assertLess(len(rows), 10)
            self.assertEqual(rows[-1]["parameters"]["name"], "Pièce 9.gcode")
            self.assertNotIn(old_id, path.read_text())

    def test_fields_with_sensitive_values_are_not_recorded(self):
        """Seuls les paramètres autorisés entrent dans une trace."""
        data = {
            "name": "fixture@example.test",
            "temperature": 215,
            "slots": [1, 3],
            "ticket": "private-ticket",
            "id": 1234,
            "password": "fixture-secret",
            "url": "https://example.test/fixture",
        }
        row = make_entry(
            "print-local",
            "opaque-reference-test",
            "printer-test",
            "https://example.test/account",
            None,
            "unknown",
            data,
        )
        self.assertEqual(row["parameters"], {"temperature": 215, "slots": [1, 3]})
        self.assertIsNone(row["printer_name"])
        self.assertIsNone(row["client"])
        self.assertNotEqual(row["request_id"], "opaque-reference-test")


class JournalMQTTTests(unittest.IsolatedAsyncioTestCase):
    async def test_upload_cancel_wins_only_before_print_order(self):
        """Une annulation n’est possible que pour le transfert actif avant envoi."""
        import asyncio
        import time
        from atelier.command_journal import JournalMQTT, PrintLaunchCancelled

        with tempfile.TemporaryDirectory() as directory:
            journal = CommandJournal(Path(directory) / "journal.jsonl")
            tracker = JournalMQTT(journal, asyncio.get_running_loop())
            entry = make_entry("save-print", "fixture-launch", "printer", None, None, None, {})
            key = ("printer", entry["request_id"])
            self.assertFalse(tracker.cancel_print_transfer(key))
            tracker.begin_print_transfer(entry)
            self.assertTrue(tracker.cancel_print_transfer(key))
            with self.assertRaises(PrintLaunchCancelled):
                tracker.mark_print_send(entry, time.time())
            tracker.end_print_transfer(entry)
            tracker.begin_print_transfer(entry)
            tracker.mark_print_send(entry, time.time())
            self.assertFalse(tracker.cancel_print_transfer(key))
            tracker.end_print_transfer(entry)

    async def test_slicer_refusal_keeps_cancel_available_for_the_next_attempt(self):
        """Après « No slicer found », Annuler bloque encore l’essai suivant et le nouvel envoi (#492)."""
        import asyncio
        from types import SimpleNamespace
        from unittest.mock import AsyncMock, patch

        from anycubic.exceptions import AnycubicSlicerNotReady
        from anycubic_cloud_api.const.enums import AnycubicOrderID
        from anycubic_cloud_api.data_models.orders import AnycubicProjectOrderRequest
        from atelier.command_journal import (
            JournalMQTT,
            PrintLaunchCancelled,
            command_mqtt_context,
        )
        from imprimante.printer_registry import printer_key
        from server import AnycubicMQTTAPI, CloudPageAPI

        with tempfile.TemporaryDirectory() as directory:
            journal = CommandJournal(Path(directory) / "journal.jsonl")
            tracker = JournalMQTT(journal, asyncio.get_running_loop())
            printer = SimpleNamespace(id=7, printer_online=True, is_available=True)
            api = object.__new__(CloudPageAPI)
            api.cloud_engine = SimpleNamespace(printer=printer, fleet_registry=None)
            entry = make_entry("temp-print", "fixture-slicer", printer_key(7), None, None, None, {})
            key = (entry["printer"], entry["request_id"])

            def order():
                """Renvoie un ordre de lancement neuf, comme chaque essai du cloud."""
                return AnycubicProjectOrderRequest(
                    order_id=AnycubicOrderID.START_PRINT, printer_id=7, project_id=0, order_data={}
                )

            send = AsyncMock(side_effect=AnycubicSlicerNotReady())
            context = command_mqtt_context.set((tracker, entry, asyncio.current_task()))
            try:
                with patch.object(AnycubicMQTTAPI, "_send_anycubic_order", new=send):
                    # Entre deux essais automatiques : rien n’est parti, l’annulation gagne.
                    tracker.begin_print_transfer(entry)
                    with self.assertRaises(AnycubicSlicerNotReady):
                        await api._send_anycubic_order(order())
                    self.assertTrue(tracker.cancel_print_transfer(key))
                    with self.assertRaises(PrintLaunchCancelled):
                        await api._send_anycubic_order(order())
                    self.assertEqual(send.await_count, 1)
                    tracker.end_print_transfer(entry)
                    # Nouvel envoi avec le même identifiant après le refus : idem.
                    tracker.begin_print_transfer(entry)
                    self.assertTrue(tracker.cancel_print_transfer(key))
                    with self.assertRaises(PrintLaunchCancelled):
                        await api._send_anycubic_order(order())
                    self.assertEqual(send.await_count, 1)
                    tracker.end_print_transfer(entry)
                    # Un ordre accepté reste, lui, impossible à annuler.
                    send.side_effect = None
                    send.return_value = "fixture-order"
                    tracker.begin_print_transfer(entry)
                    self.assertEqual(await api._send_anycubic_order(order()), "fixture-order")
                    self.assertFalse(tracker.cancel_print_transfer(key))
                    tracker.end_print_transfer(entry)
            finally:
                command_mqtt_context.reset(context)

    """Rejoue les retours du protocole sans transport cloud ni imprimante."""

    async def test_concurrent_writes_keep_recent_rows_of_oversized_journal(self):
        """Une rotation après un excès conserve les lignes lisibles et les écritures concurrentes."""
        with tempfile.TemporaryDirectory() as directory:
            path = Path(directory) / "journal.jsonl"
            journal = CommandJournal(path, max_bytes=4096)
            seed = make_entry("pause", "fixture-seed", "printer", None, None, "unknown", {})
            path.write_text("invalide\n" * 1000 + json.dumps(seed) + "\n")
            self.assertEqual(journal.rows(), [seed])
            rows = [
                make_entry("pause", f"fixture-{index}", "printer", None, None, "unknown", {})
                for index in range(8)
            ]
            await asyncio.gather(*(journal.record_async(row) for row in rows))
            self.assertEqual(
                {row["request_id"] for row in journal.rows()},
                {row["request_id"] for row in [seed, *rows]},
            )
            self.assertLessEqual(path.stat().st_size, journal.max_bytes)

    async def test_early_report_does_not_need_another_mqtt_delivery(self):
        """Un retour reçu avant HTTP est conservé et exige la bonne imprimante et le bon état."""
        import asyncio
        from atelier.command_journal import JournalMQTT, mqtt_digest

        with tempfile.TemporaryDirectory() as directory:
            journal = CommandJournal(Path(directory) / "journal.jsonl")
            tracker = JournalMQTT(journal, asyncio.get_running_loop())
            entry = make_entry(
                "pause",
                "fixture-request-pause",
                "fixture-printer",
                "Imprimante",
                None,
                "unknown",
                {},
            )
            entry["outcome"] = "envoyée"
            sent_at = time.time()
            payload = {
                "type": "print",
                "action": "pause",
                "state": "paused",
                "msgid": "fixture-cloud-reference",
            }
            tracker.receive("other-printer", payload)
            tracker.receive("fixture-printer", {**payload, "state": "pausing"})
            await asyncio.sleep(0)
            digest = mqtt_digest(payload["msgid"])
            await tracker.watch(entry, 2, digest, sent_at)
            self.assertEqual(journal.rows()[0]["outcome"], "envoyée")
            tracker.receive("fixture-printer", {**payload, "action": "resume", "state": "resumed"})
            await asyncio.sleep(0)
            self.assertEqual(journal.rows()[0]["outcome"], "envoyée")
            tracker.receive("fixture-printer", payload)
            await asyncio.sleep(0)
            self.assertEqual(entry["outcome"], "confirmée")
            await tracker.flush()
            self.assertNotIn("mqtt", journal.rows()[0])
            self.assertNotIn(payload["msgid"], journal.path.read_text())
            early = make_entry(
                "pause",
                "fixture-request-early",
                "fixture-printer",
                "Imprimante",
                None,
                "unknown",
                {},
            )
            payload["msgid"] = "fixture-early"
            sent_at = time.time()
            tracker.receive("fixture-printer", payload)
            await asyncio.sleep(0)
            await tracker.watch(early, 2, mqtt_digest(payload["msgid"]), sent_at)
            self.assertEqual(early["outcome"], "confirmée")

    async def test_axis_move_reports_confirm_or_fail_the_move(self):
        """Forme amont `axis/move` (doing, done, failed) sur données fictives : seul l’état final compte."""
        from atelier.command_journal import JournalMQTT, mqtt_digest

        with tempfile.TemporaryDirectory() as directory:
            journal = CommandJournal(Path(directory) / "journal.jsonl")
            tracker = JournalMQTT(journal, asyncio.get_running_loop())

            def move(request):
                entry = make_entry(
                    "axis", request, "fixture-printer", "Imprimante", None, "unknown", {}
                )
                entry["outcome"] = "envoyée"
                return entry

            report = {"type": "axis", "action": "move", "data": None}
            done = move("fixture-axis-done")
            await tracker.watch(done, 201, mqtt_digest("fixture-move-1"), time.time())
            tracker.receive(
                "fixture-printer", {**report, "state": "doing", "msgid": "fixture-move-1"}
            )
            await asyncio.sleep(0)
            self.assertEqual(done["outcome"], "envoyée")
            tracker.receive(
                "fixture-printer", {**report, "state": "done", "msgid": "fixture-move-1"}
            )
            await asyncio.sleep(0)
            self.assertEqual(done["outcome"], "confirmée")

            failed = move("fixture-axis-failed")
            # Le refus de la machine peut précéder la réponse HTTP du Cloud.
            sent_at = time.time()
            tracker.receive(
                "fixture-printer", {**report, "state": "failed", "msgid": "fixture-move-2"}
            )
            await asyncio.sleep(0)
            await tracker.watch(failed, 201, mqtt_digest("fixture-move-2"), sent_at)
            self.assertEqual(failed["outcome"], "échouée")
            await tracker.flush()
            # Une écriture tardive « envoyée » ne masque pas le refus constaté.
            await journal.record_async({**failed, "outcome": "envoyée"})
            outcomes = {row["request_id"]: row["outcome"] for row in journal.rows()}
            self.assertEqual(outcomes[failed["request_id"]], "échouée")
            self.assertEqual(outcomes[done["request_id"]], "confirmée")

            # Sur la S1, « Libérer les moteurs » (1213) renvoie `axis/turnOff` `done` ; les autres actions restent ignorées.
            from atelier.command_journal import MQTT_CONFIRMATIONS, MQTT_SIGNATURES

            self.assertEqual(MQTT_CONFIRMATIONS[1213], {("axis", "turnOff", "done")})
            self.assertFalse(
                any(
                    kind == "axis" and action not in ("move", "turnOff")
                    for kind, action, _ in MQTT_SIGNATURES
                )
            )

    async def test_axis_turn_off_report_confirms_the_release(self):
        """Forme observée sur la S1 (`axis/turnOff` `done`, `data` nul) : seul `done` confirme l’ordre 1213."""
        from atelier.command_journal import JournalMQTT, mqtt_digest

        with tempfile.TemporaryDirectory() as directory:
            journal = CommandJournal(Path(directory) / "journal.jsonl")
            tracker = JournalMQTT(journal, asyncio.get_running_loop())

            def release(request):
                entry = make_entry(
                    "axis-off", request, "fixture-printer", "Imprimante", None, "unknown", {}
                )
                entry["outcome"] = "envoyée"
                return entry

            report = {"type": "axis", "action": "turnOff", "data": None}
            waiting = release("fixture-release-wait")
            await tracker.watch(waiting, 1213, mqtt_digest("fixture-off-1"), time.time())
            for state in ("doing", "failed"):
                tracker.receive(
                    "fixture-printer", {**report, "state": state, "msgid": "fixture-off-1"}
                )
            await asyncio.sleep(0)
            self.assertEqual(waiting["outcome"], "envoyée")
            tracker.receive(
                "fixture-printer", {**report, "state": "done", "msgid": "fixture-off-1"}
            )
            await asyncio.sleep(0)
            self.assertEqual(waiting["outcome"], "confirmée")

            # Sans rapport, l’ordre reste « envoyée » comme avant.
            silent = release("fixture-release-silent")
            await tracker.watch(silent, 1213, mqtt_digest("fixture-off-2"), time.time())
            self.assertEqual(silent["outcome"], "envoyée")
            await tracker.flush()

    async def test_origin_is_confirmed_only_by_a_move_report(self):
        """L’origine n’est « confirmée » que par `axis/move` `done` de l’ordre d’origine, par groupe d’axes."""
        from atelier.command_journal import JournalMQTT, homing_groups, mqtt_digest

        self.assertEqual(
            homing_groups(201, {"axis": 5, "move_type": 2, "distance": 0}), ("xy", "z")
        )
        self.assertEqual(homing_groups(201, {"axis": 4, "move_type": 2, "distance": 0}), ("xy",))
        self.assertEqual(homing_groups(201, {"axis": 3, "move_type": 2, "distance": 0}), ("z",))
        self.assertEqual(homing_groups(201, {"axis": 3, "move_type": 1, "distance": 1}), ())
        self.assertEqual(homing_groups(1213, {}), ())
        self.assertEqual(homing_groups(201, None), ())

        with tempfile.TemporaryDirectory() as directory:
            journal = CommandJournal(Path(directory) / "journal.jsonl")
            tracker = JournalMQTT(journal, asyncio.get_running_loop())

            def order(request, action="axis"):
                entry = make_entry(
                    action, request, "fixture-printer", "Imprimante", None, "unknown", {}
                )
                entry["outcome"] = "envoyée"
                return entry

            async def report(action, msgid, state="done"):
                tracker.receive(
                    "fixture-printer",
                    {"type": "axis", "action": action, "state": state, "msgid": msgid},
                )
                await asyncio.sleep(0)

            home = order("fixture-home")
            await tracker.watch(home, 201, mqtt_digest("fixture-home"), time.time(), ("xy", "z"))
            # Demandée, pas encore rapportée : rien n’est confirmé.
            self.assertEqual(tracker.axes_confirmed, {})
            await report("move", "fixture-home", "doing")
            self.assertEqual(tracker.axes_confirmed, {})
            await report("move", "fixture-home")
            self.assertEqual(tracker.axes_confirmed, {"fixture-printer": {"xy", "z"}})

            # Un déplacement ordinaire (Z + 1 mm) ne change pas l’origine.
            step = order("fixture-step")
            await tracker.watch(step, 201, mqtt_digest("fixture-step"), time.time())
            await report("move", "fixture-step")
            self.assertEqual(step["outcome"], "confirmée")
            self.assertEqual(tracker.axes_confirmed, {"fixture-printer": {"xy", "z"}})

            # Une nouvelle origine Z attend son propre rapport ; XY reste confirmée.
            again = order("fixture-again")
            await tracker.watch(again, 201, mqtt_digest("fixture-again"), time.time(), ("z",))
            self.assertEqual(tracker.axes_confirmed, {"fixture-printer": {"xy"}})
            await report("move", "fixture-again")
            self.assertEqual(tracker.axes_confirmed, {"fixture-printer": {"xy", "z"}})

            # La libération des moteurs efface tout, avant même son rapport.
            release = order("fixture-release", "axis-off")
            await tracker.watch(release, 1213, mqtt_digest("fixture-release"), time.time())
            self.assertEqual(tracker.axes_confirmed, {})

            # Un refus de la machine ne confirme rien.
            refused = order("fixture-refused")
            await tracker.watch(refused, 201, mqtt_digest("fixture-refused"), time.time(), ("xy",))
            await report("move", "fixture-refused", "failed")
            self.assertEqual(refused["outcome"], "échouée")
            self.assertEqual(tracker.axes_confirmed, {})
            await tracker.flush()

    async def test_restarts_and_expired_reports(self):
        """La référence est rechargée depuis le disque et un ancien retour reste sans effet."""
        import asyncio
        from atelier.command_journal import JournalMQTT, MQTT_WINDOW, mqtt_digest

        with tempfile.TemporaryDirectory() as directory:
            journal = CommandJournal(Path(directory) / "journal.jsonl")
            tracker = JournalMQTT(journal, asyncio.get_running_loop())
            entry = make_entry(
                "delete-local",
                "fixture-delete-local",
                "fixture-printer",
                "Imprimante",
                None,
                "unknown",
                {},
            )
            entry["outcome"] = "acceptée"
            sent_at = time.time()
            payload = {"type": "file", "action": "deleteLocal", "state": "success", "msgid": 12345}
            digest = mqtt_digest(payload["msgid"])
            await tracker.watch(entry, 104, digest, sent_at)
            restart = JournalMQTT(journal, asyncio.get_running_loop())
            restart.apply_report(
                ("fixture-printer", digest),
                ("file", "deleteLocal", "success"),
                sent_at + MQTT_WINDOW + 1,
            )
            self.assertEqual(journal.rows()[0]["outcome"], "acceptée")
            restart.receive("fixture-printer", payload)
            await asyncio.sleep(0)
            await restart.flush()
            self.assertEqual(journal.rows()[0]["outcome"], "confirmée")

    async def test_cloud_order_and_router_correlate_the_same_request(self):
        """Rejoue l’envoi HTTP et le routeur MQTT, sans broker ni commande physique."""
        import asyncio
        from types import SimpleNamespace
        from unittest.mock import AsyncMock, patch

        from atelier.command_journal import JournalMQTT, command_mqtt_context
        from imprimante.printer_registry import printer_key
        from server import (
            AnycubicBaseOrderRequest,
            AnycubicMQTTAPI,
            CloudMQTTTransport,
            CloudPageAPI,
            Engine,
        )

        with tempfile.TemporaryDirectory() as directory:
            journal = CommandJournal(Path(directory) / "journal.jsonl")
            engine = Engine()
            engine.printer = SimpleNamespace(id=7, key="fixture-machine")
            engine.command_mqtt = JournalMQTT(journal, asyncio.get_running_loop())
            api = object.__new__(CloudPageAPI)
            api.cloud_engine = engine
            entry = make_entry(
                "pause", "fixture-request-pause", printer_key(7), "Imprimante", None, "unknown", {}
            )
            entry["outcome"] = "inconnue"
            report = {
                "type": "print",
                "action": "pause",
                "state": "paused",
                "msgid": "fixture-order",
            }
            topic = "anycubic/anycubicCloud/v1/printer/app/20025/fixture-machine/print/report"
            message = SimpleNamespace(topic=topic, payload=json.dumps(report).encode(), retain=True)
            context = command_mqtt_context.set((engine.command_mqtt, entry, asyncio.current_task()))
            try:
                with patch.object(
                    AnycubicMQTTAPI, "_send_anycubic_order", AsyncMock(return_value="fixture-order")
                ):
                    result = await api._send_anycubic_order(
                        AnycubicBaseOrderRequest(order_id=2, printer_id=7)
                    )
                self.assertEqual(result, "fixture-order")
            finally:
                command_mqtt_context.reset(context)
            with patch.object(CloudMQTTTransport, "_mqtt_message_router"):
                api._mqtt_message_router(message)
                await asyncio.sleep(0)
                self.assertEqual(entry["outcome"], "inconnue")
                message.retain = False
                api._mqtt_message_router(message)
                await asyncio.sleep(0)
            await engine.command_mqtt.flush()
            self.assertEqual(journal.rows()[0]["outcome"], "confirmée")
            # Le mode Développeur indique le canal sans recopier le sujet ni la référence machine.
            received = [
                event for event in engine.developer_signals.read() if event["phase"] == "receive"
            ]
            self.assertEqual({event["canal"] for event in received}, {"app"})
            self.assertNotIn("fixture-machine", json.dumps(received))

    async def test_print_start_requires_matching_non_retained_order_report(self):
        """Le démarrage observé est isolé par ordre et par imprimante."""
        import asyncio
        import time
        from atelier.command_journal import JournalMQTT, mqtt_digest

        with tempfile.TemporaryDirectory() as directory:
            journal = CommandJournal(Path(directory) / "journal.jsonl")
            tracker = JournalMQTT(journal, asyncio.get_running_loop())
            entry = make_entry(
                "print-cloud", "fixture-launch", "fixture-printer", None, None, None, {}
            )
            key = ("fixture-printer", entry["request_id"])
            digest = mqtt_digest("fixture-order")
            await tracker.watch(entry, 1, digest, time.time())
            signature = ("print", "start", "printing")
            tracker.apply_report(("other-printer", digest), signature, time.time())
            tracker.apply_report(
                ("fixture-printer", mqtt_digest("another-order")), signature, time.time()
            )
            self.assertNotIn(key, tracker.print_starts)
            tracker.apply_report(("fixture-printer", digest), signature, time.time())
            self.assertIn(key, tracker.print_starts)
            await tracker.flush()


class JournalRefusalTests(unittest.IsolatedAsyncioTestCase):
    """Vérifie qu’un refus prouvé libère l’identifiant sans masquer un résultat meilleur."""

    async def test_proven_refusal_replaces_unknown_only(self):
        """Un refus « No slicer found » remplace « inconnue », jamais « acceptée » (#492)."""
        from aiohttp import web
        from aiohttp.test_utils import make_mocked_request
        from atelier.command_journal_web import COMMAND_JOURNAL_KEY, recorded_command

        with tempfile.TemporaryDirectory() as directory:
            journal = CommandJournal(Path(directory) / "journal.jsonl")
            app = web.Application()
            app[COMMAND_JOURNAL_KEY] = journal
            request = make_mocked_request("POST", "/upload", app=app)
            request["printer_key"] = "printer"
            entry = make_entry("temp-print", "fixture-refusal-01", "printer", None, None, None, {})
            entry["outcome"] = "inconnue"
            journal.record(entry)
            entry["outcome"] = "refusée"
            journal.record(entry)
            self.assertEqual(journal.rows()[0]["outcome"], "inconnue")
            self.assertIsNotNone(await recorded_command(request, "fixture-refusal-01"))
            await journal.record_async(entry, proven_refusal=True)
            self.assertEqual([row["outcome"] for row in journal.rows()], ["refusée"])
            self.assertIsNone(await recorded_command(request, "fixture-refusal-01"))
            for better in ("envoyée", "acceptée", "confirmée", "échouée"):
                entry["outcome"] = better
                journal.record(entry)
                entry["outcome"] = "refusée"
                journal.record(entry, proven_refusal=True)
                self.assertEqual(journal.rows()[0]["outcome"], better)
