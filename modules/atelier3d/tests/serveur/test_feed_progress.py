"""Suivi du chargement et du retrait ACE (#556), sur données fictives : aucun ordre réel n’est envoyé."""

import json
import unittest
from types import SimpleNamespace
from unittest.mock import AsyncMock, patch

import server as adapter
from imprimante.feed_progress import (
    MAX_REPORTS,
    REACTION_SECONDS,
    RUNNING_SECONDS,
    FeedProgress,
    machine_busy,
)
from imprimante.printer_commands import execute_command

TOPIC = "anycubic/anycubicCloud/v1/printer/public/20025/fixture-device/multiColorBox/report"
# Forme lue par la bibliothèque amont (rapport « done » avec loaded_slot et feed_status) ;
# les valeurs de current_status sont fictives : leur sens n’est pas prouvé sur la S1.
FEED_REPORT = {
    "type": "multiColorBox",
    "action": "feedFilament",
    "state": "done",
    "code": 200,
    "msgid": "fixture-msg",
    "data": {
        "multi_color_box": [
            {
                "id": 0,
                "loaded_slot": 0,
                "feed_status": {"slot_index": 0, "type": 1, "current_status": 3, "code": 0},
                "fixture-private-field": "fixture-private-value",
            }
        ]
    },
}
FAILED_FEED = {"type": "multiColorBox", "action": "feedFilament", "state": "failed", "code": 10107}


class Clock:
    """Horloge réglable pour le délai de réaction."""

    def __init__(self):
        """Part de zéro."""
        self.value = 0.0

    def __call__(self):
        """Renvoie l’instant courant."""
        return self.value


def machine(busy=False, available=True, printing=False):
    """Imprimante fictive avec un ACE et des ordres de chargement simulés."""
    return SimpleNamespace(
        key="fixture-device",
        connected_ace_units=1,
        is_busy=busy,
        is_available=available,
        latest_project_print_in_progress=printing,
        multi_color_box_feed_filament=AsyncMock(return_value="accepted"),
        multi_color_box_retract_filament=AsyncMock(return_value="accepted"),
    )


class FeedProgressTest(unittest.TestCase):
    """Les étapes viennent de ce que la machine a dit, jamais d’une supposition."""

    def setUp(self):
        """Une opération de chargement de l’emplacement 2, horloge à zéro."""
        self.clock = Clock()
        self.progress = FeedProgress(self.clock)
        self.progress.start("load", 0, 1)

    def test_phases_follow_busy_then_idle(self):
        """Envoyé, puis en cours quand la machine se dit occupée, puis terminé à son retour au repos."""
        self.assertEqual(self.progress.phase(), "sent")
        self.assertTrue(self.progress.blocking())
        self.progress.machine(False)
        self.assertEqual(self.progress.phase(), "sent", "au repos avant d’avoir été occupée")
        self.progress.machine(True)
        self.assertEqual(self.progress.phase(), "running")
        self.progress.machine(None)
        self.assertEqual(self.progress.phase(), "running", "état inconnu : rien ne change")
        self.progress.machine(False)
        self.assertEqual(self.progress.phase(), "ended")
        self.assertFalse(self.progress.blocking())
        self.progress.machine(True)
        self.assertEqual(
            self.progress.phase(), "ended", "une autre activité ne rouvre pas l’opération"
        )

    def test_no_reaction_after_delay(self):
        """Sans réaction de la machine, le renvoi reste bloqué pendant le délai, puis redevient possible."""
        self.clock.value = REACTION_SECONDS - 1
        self.assertTrue(self.progress.blocking())
        self.clock.value = REACTION_SECONDS
        self.assertEqual(self.progress.phase(), "no_reaction")
        self.assertFalse(self.progress.blocking())

    def test_running_is_bounded_when_the_idle_report_is_lost(self):
        """Rapport « au repos » perdu, machine silencieuse : l’opération cesse de bloquer après la borne."""
        self.progress.machine(True)
        self.clock.value = RUNNING_SECONDS - 1
        self.assertEqual(self.progress.phase(), "running")
        self.progress.machine(True)
        self.clock.value = 2 * RUNNING_SECONDS - 2
        self.assertTrue(self.progress.blocking(), "la borne part du dernier « occupée » reçu")
        self.clock.value = 2 * RUNNING_SECONDS - 1
        self.assertEqual(self.progress.phase(), "end_unseen")
        self.assertFalse(self.progress.blocking())
        self.assertFalse(self.progress.public(available=False)["retry_allowed"])
        self.assertTrue(self.progress.public(available=True)["retry_allowed"])

    def test_reports_are_kept_raw_and_without_private_fields(self):
        """Les champs de feed_status sont gardés tels quels, sans le reste du rapport."""
        self.assertTrue(self.progress.observe(FEED_REPORT))
        report = self.progress.public()["reports"][0]
        self.assertEqual(report["state"], "done")
        self.assertEqual(report["code"], 200)
        self.assertEqual(report["loaded_slot"], 0)
        self.assertEqual(
            report["feed_status"], {"type": 1, "current_status": 3, "code": 0, "slot_index": 0}
        )
        self.assertNotIn("fixture", json.dumps(self.progress.public()))
        self.assertFalse(self.progress.observe({"type": "tempature", "action": "auto"}))

    def test_odd_values_are_not_trusted(self):
        """Booléen, texte ou état illisible deviennent None ou vide ; un autre boîtier n’est pas lu."""
        self.progress.observe(
            {
                "type": "multiColorBox",
                "action": "feedFilament",
                "state": "fixture private/..",
                "code": True,
                "data": {
                    "multi_color_box": [
                        {"id": 0, "loaded_slot": "1", "feed_status": {"current_status": "3"}}
                    ]
                },
            }
        )
        self.progress.observe(
            {**FEED_REPORT, "data": {"multi_color_box": [{"id": 1, "loaded_slot": 2}]}}
        )
        first, second = self.progress.public()["reports"]
        self.assertEqual(first["state"], "")
        self.assertIsNone(first["code"])
        self.assertIsNone(first["loaded_slot"])
        self.assertIsNone(first["feed_status"]["current_status"])
        self.assertIsNone(second["loaded_slot"])
        self.assertIsNone(second["feed_status"])

    def test_report_list_is_bounded(self):
        """Seuls les derniers rapports de l’opération sont gardés."""
        for _ in range(MAX_REPORTS + 3):
            self.progress.observe(FEED_REPORT)
        self.assertEqual(len(self.progress.public()["reports"]), MAX_REPORTS)

    def test_machine_error_during_operation_is_kept(self):
        """Une erreur machine (ici 10107, vue pendant l’essai C4) reste attachée à l’opération."""
        self.progress.observe(FAILED_FEED)
        self.progress.observe({"type": "print", "action": "start", "code": 11519})
        self.assertEqual(self.progress.public()["error_code"], 10107)

    def test_nothing_is_read_after_the_end(self):
        """Après le retour au repos, les rapports suivants ne sont plus attribués à l’opération."""
        self.progress.machine(True)
        self.progress.machine(False)
        self.assertFalse(self.progress.observe(FAILED_FEED))
        self.assertIsNone(self.progress.public()["error_code"])

    def test_retry_only_when_ended_and_idle(self):
        """Réessayer est proposé quand l’opération est finie ou sans effet, machine au repos."""
        self.assertFalse(self.progress.public(available=True)["retry_allowed"])
        self.progress.machine(True)
        self.assertFalse(self.progress.public(available=True)["retry_allowed"])
        self.progress.machine(False)
        self.assertFalse(self.progress.public(available=False)["retry_allowed"])
        public = self.progress.public(available=True)
        self.assertTrue(public["retry_allowed"])
        self.assertEqual((public["action"], public["box_id"], public["slot"]), ("load", 0, 2))

    def test_nozzle_target_left_after_the_end(self):
        """Consigne de buse restée active une fois l’opération finie (essai C4, 23:37 : 250 °C)."""
        self.progress.machine(True)
        # Pendant l’opération, la chauffe est attendue : rien n’est signalé.
        self.assertIsNone(
            self.progress.public(available=True, nozzle_target=250)["nozzle_target_left"]
        )
        self.progress.machine(False)
        self.assertEqual(
            self.progress.public(available=True, nozzle_target=250)["nozzle_target_left"], 250
        )
        self.assertIsNone(
            self.progress.public(available=False, nozzle_target=250)["nozzle_target_left"]
        )
        self.assertIsNone(
            self.progress.public(available=True, nozzle_target=0)["nozzle_target_left"]
        )
        self.assertIsNone(self.progress.public(available=True)["nozzle_target_left"])
        for odd in (True, "250", 250.0, -5, 321):
            with self.subTest(odd=odd):
                self.assertIsNone(
                    self.progress.public(available=True, nozzle_target=odd)["nozzle_target_left"]
                )

    def test_nozzle_target_left_also_when_the_end_was_not_seen(self):
        """Fin non vue (borne dépassée) : la consigne est signalée ; sans réaction, elle ne l’est pas."""
        self.clock.value = REACTION_SECONDS
        self.assertEqual(self.progress.phase(), "no_reaction")
        self.assertIsNone(
            self.progress.public(available=True, nozzle_target=250)["nozzle_target_left"]
        )
        self.progress.machine(True)
        self.clock.value += RUNNING_SECONDS
        self.assertEqual(self.progress.phase(), "end_unseen")
        self.assertEqual(
            self.progress.public(available=True, nozzle_target=250)["nozzle_target_left"], 250
        )

    def test_printer_change_forgets_operation(self):
        """L’opération de l’ancienne imprimante ne s’affiche pas sur la nouvelle."""
        self.progress.follow("fixture-device")
        self.progress.start("unload", 0, None)
        self.progress.follow("fixture-device")
        self.assertIsNotNone(self.progress.public())
        self.progress.follow("fixture-other")
        self.assertIsNone(self.progress.public())

    def test_machine_busy_reads_known_states_only(self):
        """Occupée, au repos, ou inconnue (hors ligne ou sans état)."""
        self.assertIs(machine_busy(SimpleNamespace(is_busy=True, is_available=False)), True)
        self.assertIs(machine_busy(SimpleNamespace(is_busy=False, is_available=True)), False)
        self.assertIsNone(machine_busy(SimpleNamespace(is_busy=False, is_available=False)))
        self.assertIsNone(machine_busy(object()))


class FeedCommandGuardTest(unittest.IsolatedAsyncioTestCase):
    """Demande du propriétaire : pas de nouvel ordre tant que la machine est occupée."""

    def target(self, printer):
        """Moteur fictif avec son suivi de chargement."""
        return SimpleNamespace(printer=printer, api=object(), feed_progress=FeedProgress(Clock()))

    async def test_busy_or_printing_machine_refuses_load_and_unload(self):
        """Occupée, état inconnu ou impression en cours : aucun ordre n’est envoyé."""
        for printer, message in (
            (machine(busy=True, available=False), "Imprimante occupée"),
            (machine(busy=False, available=False), "État de l’imprimante inconnu"),
            (machine(printing=True), "Imprimante occupée"),
        ):
            for name in ("feed", "retract"):
                with self.subTest(name=name, printer=printer):
                    with self.assertRaisesRegex(ValueError, message):
                        await execute_command(self.target(printer), name, {"box": 0, "slot": 1})
                    printer.multi_color_box_feed_filament.assert_not_awaited()
                    printer.multi_color_box_retract_filament.assert_not_awaited()

    async def test_second_send_waits_for_the_first(self):
        """Juste après un envoi, même machine encore au repos, un second ordre est refusé."""
        printer = machine()
        target = self.target(printer)
        await execute_command(target, "feed", {"box": 0, "slot": 2})
        printer.multi_color_box_feed_filament.assert_awaited_once_with(
            slot_index=1, box_id=0, finish=False
        )
        self.assertEqual(target.feed_progress.public()["slot"], 2)
        with self.assertRaisesRegex(ValueError, "Imprimante occupée"):
            await execute_command(target, "retract", {"box": 0})
        printer.multi_color_box_retract_filament.assert_not_awaited()
        target.feed_progress.machine(True)
        target.feed_progress.machine(False)
        await execute_command(target, "retract", {"box": 0})
        self.assertEqual(target.feed_progress.public()["action"], "unload")
        self.assertIsNone(target.feed_progress.public()["slot"])

    async def test_lost_idle_report_does_not_block_forever(self):
        """Occupée vue, puis plus aucun message MQTT, cloud au repos : un renvoi redevient possible."""
        printer = machine()
        clock = Clock()
        target = SimpleNamespace(printer=printer, api=object(), feed_progress=FeedProgress(clock))
        await execute_command(target, "feed", {"box": 0, "slot": 1})
        target.feed_progress.machine(True)
        clock.value = RUNNING_SECONDS - 1
        with self.assertRaisesRegex(ValueError, "Imprimante occupée"):
            await execute_command(target, "feed", {"box": 0, "slot": 1})
        clock.value = RUNNING_SECONDS
        await execute_command(target, "feed", {"box": 0, "slot": 1})
        self.assertEqual(printer.multi_color_box_feed_filament.await_count, 2)
        self.assertEqual(target.feed_progress.phase(), "sent")

    async def test_refused_order_is_not_tracked(self):
        """Un ordre que le cloud n’accepte pas ne bloque pas l’envoi suivant."""
        printer = machine()
        printer.multi_color_box_feed_filament = AsyncMock(return_value=None)
        target = self.target(printer)
        with self.assertRaises(ValueError):
            await execute_command(target, "feed", {"box": 0, "slot": 1})
        self.assertIsNone(target.feed_progress.public())

    async def test_uncertain_send_still_blocks(self):
        """Résultat incertain après l’envoi : l’ordre a pu partir, le renvoi immédiat reste bloqué."""
        printer = machine()
        printer.multi_color_box_feed_filament = AsyncMock(side_effect=TimeoutError())
        target = self.target(printer)
        with self.assertRaises(TimeoutError):
            await execute_command(target, "feed", {"box": 0, "slot": 1})
        self.assertTrue(target.feed_progress.blocking())

    async def test_finish_is_not_blocked_and_keeps_current_operation(self):
        """« Terminer » reste possible pendant l’opération et n’efface pas son suivi."""
        printer = machine()
        target = self.target(printer)
        await execute_command(target, "feed", {"box": 0, "slot": 1})
        target.feed_progress.machine(True)
        printer.is_busy, printer.is_available = True, False
        await execute_command(target, "feed", {"box": 0, "slot": 1, "finish": True})
        printer.multi_color_box_feed_filament.assert_awaited_with(
            slot_index=0, box_id=0, finish=True
        )
        self.assertEqual(target.feed_progress.public()["phase"], "running")


class FeedProgressSnapshotTest(unittest.TestCase):
    """L’état envoyé au navigateur porte la consigne de buse restée après l’opération."""

    def test_snapshot_signals_nozzle_target_left(self):
        """La consigne publiée (`target_nozzle_temp`) est celle que le suivi signale."""
        engine = adapter.Engine()
        engine.printer = SimpleNamespace(
            key="fixture-device",
            printer_online=True,
            multi_color_box=[],
            is_busy=False,
            is_available=True,
            latest_project_target_nozzle_temp=250,
        )
        engine.api = SimpleNamespace()
        engine.feed_progress.follow("fixture-device")
        engine.feed_progress.start("unload", 0, None)
        engine.feed_progress.machine(True)
        engine.feed_progress.machine(False)
        printer = engine.snapshot()["printer"]
        self.assertEqual(printer["target_nozzle_temp"], 250)
        self.assertEqual(printer["feed_progress"]["phase"], "ended")
        self.assertEqual(printer["feed_progress"]["nozzle_target_left"], 250)


class FeedProgressRouterTest(unittest.TestCase):
    """Le routeur MQTT nourrit le suivi, puis l’état de la machine relu par la bibliothèque."""

    def route(self, owner, payload, topic=TOPIC, retain=False):
        """Livre un rapport fictif au routeur de l’atelier, bibliothèque neutralisée."""
        api = object.__new__(adapter.CloudPageAPI)
        api.cloud_engine = owner
        with patch.object(adapter.CloudMQTTTransport, "_mqtt_message_router", return_value=None):
            api._mqtt_message_router(
                SimpleNamespace(topic=topic, payload=json.dumps(payload).encode(), retain=retain)
            )

    def owner(self):
        """Moteur réel, imprimante fictive occupée par un chargement."""
        owner = adapter.Engine()
        owner.printer = SimpleNamespace(
            key="fixture-device", id=7, is_busy=True, is_available=False
        )
        owner.feed_progress.follow("fixture-device")
        owner.feed_progress.start("load", 0, 0)
        return owner

    def test_reports_and_states_reach_the_tracker(self):
        """Rapport de chargement, erreur, occupation puis retour au repos."""
        owner = self.owner()
        self.route(owner, FEED_REPORT)
        self.route(owner, FAILED_FEED)
        self.assertEqual(owner.feed_progress.phase(), "running")
        owner.printer.is_busy, owner.printer.is_available = False, True
        self.route(owner, {"type": "status", "action": "workReport", "state": "free"})
        public = owner.feed_progress.public(available=True)
        self.assertEqual(public["phase"], "ended")
        self.assertEqual(public["error_code"], 10107)
        self.assertEqual([row["state"] for row in public["reports"]], ["done", "failed"])

    def test_retained_or_foreign_reports_are_ignored(self):
        """Un message retenu ou d’une autre imprimante ne change pas l’opération."""
        owner = self.owner()
        self.route(owner, FAILED_FEED, retain=True)
        self.route(owner, FAILED_FEED, TOPIC.replace("fixture-device", "fixture-other"))
        public = owner.feed_progress.public()
        self.assertEqual(public["phase"], "sent")
        self.assertEqual(public["reports"], [])
        self.assertIsNone(public["error_code"])


class FeedProgressRealS1SequencesTest(unittest.TestCase):
    """Suites de rapports relevées sur la Kobra S1 le 19/11/2026 (#556), rejouées sans imprimante.

    Forme partielle : du relevé ne sont connus que `type` et `current_status` de `feed_status`,
    la phase de fin et `loaded_slot` de la dernière étape. `code`, `slot_index`, `loaded_slot`
    des étapes intermédiaires et l'ordre exact par rapport à `workReport busy` n'ont pas été
    relevés : ils restent absents ici, donc lus comme « inconnus ».
    """

    route = FeedProgressRouterTest.route

    def owner(self, action, slot):
        """Moteur réel, imprimante fictive libre, opération lancée comme depuis l'atelier."""
        owner = adapter.Engine()
        owner.printer = SimpleNamespace(
            key="fixture-device", id=7, is_busy=False, is_available=True
        )
        owner.feed_progress.follow("fixture-device")
        owner.feed_progress.start(action, 0, slot)
        return owner

    def work_report(self, owner, busy):
        """Rapport `status/workReport` busy ou free, l'état relu par la bibliothèque étant simulé."""
        owner.printer.is_busy, owner.printer.is_available = busy, not busy
        state = "busy" if busy else "free"
        self.route(owner, {"type": "status", "action": "workReport", "state": state})

    def step(self, owner, kind, status, loaded_slot=None):
        """Rapport `feed_status` d'une étape ; `loaded_slot` n'est présent que si le relevé le donne."""
        box = {"id": 0, "feed_status": {"type": kind, "current_status": status}}
        if loaded_slot is not None:
            box["loaded_slot"] = loaded_slot
        self.route(
            owner,
            {
                "type": "multiColorBox",
                "action": "feedFilament",
                "state": "done",
                "data": {"multi_color_box": [box]},
            },
        )

    def steps(self, owner):
        """Couples (type, current_status) des étapes gardées, dans l'ordre reçu."""
        return [
            (row["feed_status"]["type"], row["feed_status"]["current_status"])
            for row in owner.feed_progress.public()["reports"]
        ]

    def test_unload_sequence_ends_with_no_slot_loaded(self):
        """Retrait : type 2 (1, 2, 11) puis type 3 ; fin vue, aucune erreur, emplacement -1."""
        owner = self.owner("unload", None)
        self.work_report(owner, busy=True)
        for status in (1, 2, 11):
            self.step(owner, 2, status)
        self.assertEqual(owner.feed_progress.phase(), "running")
        self.step(owner, 3, 11, loaded_slot=-1)
        self.work_report(owner, busy=False)
        public = owner.feed_progress.public(available=True, nozzle_target=0)
        self.assertEqual(self.steps(owner), [(2, 1), (2, 2), (2, 11), (3, 11)])
        self.assertEqual(public["phase"], "ended")
        self.assertIsNone(public["error_code"])
        self.assertEqual(public["reports"][-1]["loaded_slot"], -1)
        self.assertIsNone(public["reports"][0]["feed_status"]["slot_index"])
        self.assertIsNone(public["reports"][0]["feed_status"]["code"])
        self.assertIsNone(public["nozzle_target_left"], "la machine remet seule la buse à 0")

    def test_load_sequence_ends_with_slot_one_loaded_and_retry_allowed(self):
        """Chargement de l'emplacement 1 : type 1 (1, 2, 3, 10), loaded_slot 0 ; la buse reste à 250."""
        owner = self.owner("load", 0)
        self.work_report(owner, busy=True)
        for status in (1, 2, 3):
            self.step(owner, 1, status)
        self.assertEqual(owner.feed_progress.phase(), "running")
        self.step(owner, 1, 10, loaded_slot=0)
        self.work_report(owner, busy=False)
        public = owner.feed_progress.public(available=True, nozzle_target=250)
        self.assertEqual(self.steps(owner), [(1, 1), (1, 2), (1, 3), (1, 10)])
        self.assertEqual(public["phase"], "ended")
        self.assertIsNone(public["error_code"])
        self.assertTrue(public["retry_allowed"])
        self.assertEqual(public["slot"], 1, "emplacement 1 affiché, compté à partir de 1")
        self.assertEqual(public["reports"][-1]["loaded_slot"], 0, "compté à partir de 0")
        self.assertEqual(public["nozzle_target_left"], 250)


if __name__ == "__main__":
    unittest.main()
