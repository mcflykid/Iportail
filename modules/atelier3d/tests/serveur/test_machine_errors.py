"""Alerte d’erreur machine lue dans le champ code des rapports MQTT (#557), sur données fictives."""

import json
import unittest
from types import SimpleNamespace
from unittest.mock import AsyncMock, patch

import server as adapter
from imprimante.machine_errors import (
    FIRST_CODE,
    IGNORED_CODES,
    LAST_CODE,
    MACHINE_ERROR_TEXTS,
    MachineErrors,
    machine_error_code,
)
from notifications.notification_service import ERROR_CATALOGUE, ERROR_HELP

TOPIC = "anycubic/anycubicCloud/v1/printer/public/20025/fixture-device/multiColorBox/report"
# Forme supposée d’un échec de chargement : seul le champ code est établi par l’atelier officiel.
FAILED_FEED = {
    "type": "multiColorBox",
    "action": "feedFilament",
    "state": "failed",
    "code": 10107,
    "msgid": "fixture-msg",
    "data": {"fixture-private-field": "fixture-private-value"},
}


class MachineErrorCodeTest(unittest.TestCase):
    """La plage et les exclusions suivent la règle de l’atelier officiel."""

    def test_only_machine_error_range_counts(self):
        """10000 à 19999 est une alerte ; 0, 200, texte, booléen et hors plage n’en sont pas."""
        self.assertEqual(machine_error_code({"code": 10107}), 10107)
        self.assertEqual(machine_error_code({"code": 19999}), 19999)
        for code in (0, 200, 9999, 20000, -10107, "10107", True, None, 10107.0):
            self.assertIsNone(machine_error_code({"code": code}), code)
        self.assertIsNone(machine_error_code({}))
        self.assertIsNone(machine_error_code(None))
        self.assertIsNone(machine_error_code([10107]))

    def test_codes_excluded_by_official_workshop_are_ignored(self):
        """Les lumières (10347 à 10349), 10502, 11401 et 11402 ne deviennent pas une alerte."""
        for code in (10347, 10348, 10349, 10502, 11401, 11402):
            self.assertIsNone(machine_error_code({"code": code}), code)


class MachineErrorsTest(unittest.TestCase):
    """Une alerte reste visible jusqu’à sa fermeture et ne se répète pas pour le même code."""

    def test_new_code_replaces_and_same_code_is_not_repeated(self):
        """Le même code répété ne crée pas de nouvelle alerte ; un autre code la remplace."""
        errors = MachineErrors()
        self.assertTrue(errors.observe(FAILED_FEED))
        first = errors.current["at"]
        self.assertFalse(errors.observe(FAILED_FEED))
        self.assertEqual(errors.current["at"], first)
        self.assertTrue(errors.observe({"type": "print", "action": "start", "code": 11519}))
        self.assertEqual(errors.current["code"], 11519)

    def test_normal_report_does_not_clear_alert(self):
        """Comme l’atelier officiel, un rapport normal (200) ne ferme pas l’alerte."""
        errors = MachineErrors()
        errors.observe(FAILED_FEED)
        self.assertFalse(errors.observe({"type": "tempature", "action": "auto", "code": 200}))
        self.assertEqual(errors.current["code"], 10107)

    def test_dismiss_needs_the_displayed_code(self):
        """Fermer un autre code ne ferme rien ; après fermeture, le code peut revenir."""
        errors = MachineErrors()
        errors.observe(FAILED_FEED)
        self.assertFalse(errors.dismiss(11519))
        self.assertIsNotNone(errors.public())
        self.assertTrue(errors.dismiss(10107))
        self.assertIsNone(errors.public())
        self.assertFalse(errors.dismiss(10107))
        self.assertTrue(errors.observe(FAILED_FEED))

    def test_public_alert_keeps_only_code_time_and_report_name(self):
        """Le navigateur reçoit code, heure, type et action ; jamais le contenu du rapport."""
        errors = MachineErrors()
        errors.observe(FAILED_FEED)
        public = errors.public()
        self.assertEqual(public["code"], 10107)
        self.assertEqual(public["report"], "multiColorBox/feedFilament")
        self.assertNotIn("fixture", json.dumps(public))
        errors.dismiss(10107)
        errors.observe({"type": "fixture private/../x", "action": "feed Filament!", "code": 10107})
        self.assertEqual(errors.public()["report"], "")

    def test_sheet_when_catalogue_has_one_and_wiki_otherwise(self):
        """Avec une fiche : son titre et sa page ; sans fiche : la liste des codes du wiki Anycubic."""
        known = next(code for code in sorted(ERROR_CATALOGUE) if 10000 <= int(code) <= 19999)
        errors = MachineErrors()
        errors.observe({"type": "print", "action": "start", "code": int(known)})
        public = errors.public()
        self.assertTrue(public["sheet"])
        self.assertEqual(public["title"], ERROR_CATALOGUE[known]["title"])
        self.assertEqual(public["help_url"], ERROR_CATALOGUE[known]["source"].split("#", 1)[0])
        errors.observe({"type": "print", "action": "start", "code": 19998})
        public = errors.public()
        self.assertFalse(public["sheet"])
        self.assertEqual(public["title"], "")
        self.assertEqual(public["text"], "")
        self.assertEqual(public["help_url"], ERROR_HELP)

    def test_text_of_slicer_next_with_sheet(self):
        """Avec une fiche (10107), le texte de Slicer Next accompagne aussi le code."""
        errors = MachineErrors()
        errors.observe(FAILED_FEED)
        public = errors.public()
        self.assertTrue(public["sheet"])
        self.assertEqual(public["text"], "Abnormal consumables, please reload consumables")

    def test_text_of_slicer_next_without_sheet(self):
        """Sans fiche de l’atelier (10108), le texte de Slicer Next reste joint au code."""
        self.assertNotIn("10108", ERROR_CATALOGUE)
        errors = MachineErrors()
        errors.observe({"type": "print", "action": "start", "code": 10108})
        public = errors.public()
        self.assertFalse(public["sheet"])
        self.assertEqual(public["title"], "")
        self.assertEqual(public["text"], "Print scratch, please detect nozzle and hotbed distance")
        self.assertEqual(public["help_url"], ERROR_HELP)


class MachineErrorTextsTest(unittest.TestCase):
    """La table des textes ne garde que les codes qu’une alerte peut porter, tous lisibles."""

    def test_only_alert_codes_with_short_plain_text(self):
        """Chaque code est dans la plage, hors exclusions, avec un texte court sans adresse."""
        self.assertGreater(len(MACHINE_ERROR_TEXTS), 200)
        for code, text in MACHINE_ERROR_TEXTS.items():
            self.assertTrue(FIRST_CODE <= int(code) <= LAST_CODE, code)
            self.assertNotIn(int(code), IGNORED_CODES)
            self.assertTrue(0 < len(text) <= 300, code)
            self.assertNotRegex(text, r"https?:|www\.|@", code)


class MachineErrorRouterTest(unittest.IsolatedAsyncioTestCase):
    """Le routeur MQTT de l’atelier lit le code avant la bibliothèque, quel que soit l’état."""

    def route(self, owner, payload, topic=TOPIC, retain=False):
        """Livre un rapport fictif au routeur de l’atelier, bibliothèque neutralisée."""
        api = object.__new__(adapter.CloudPageAPI)
        api.cloud_engine = owner
        with patch.object(adapter.CloudMQTTTransport, "_mqtt_message_router", return_value=None):
            api._mqtt_message_router(
                SimpleNamespace(topic=topic, payload=json.dumps(payload).encode(), retain=retain)
            )

    def test_failed_report_unknown_to_library_raises_alert(self):
        """Un état d’échec que la bibliothèque ignore donne quand même l’alerte et une ligne au journal."""
        owner = adapter.Engine()
        owner.printer = SimpleNamespace(key="fixture-device", id=7)
        self.route(owner, FAILED_FEED)
        self.assertEqual(owner.machine_errors.current["code"], 10107)
        self.assertEqual(
            owner.events[0]["state"],
            "Erreur machine 10107 : Abnormal consumables, please reload consumables",
        )
        self.assertNotIn("fixture-private", json.dumps(list(owner.events)))

    def test_other_printer_report_does_not_raise_alert(self):
        """Le code d’une autre imprimante du compte ne s’affiche pas sur celle-ci."""
        owner = adapter.Engine()
        owner.printer = SimpleNamespace(key="fixture-device", id=7)
        self.route(owner, FAILED_FEED, TOPIC.replace("fixture-device", "fixture-other"))
        self.assertIsNone(owner.machine_errors.current)

    def test_retained_report_does_not_bring_back_dismissed_alert(self):
        """Le message retenu rejoué à chaque reconnexion ne rouvre pas une alerte déjà fermée."""
        owner = adapter.Engine()
        owner.printer = SimpleNamespace(key="fixture-device", id=7)
        self.route(owner, FAILED_FEED)
        owner.machine_errors.dismiss(10107)
        self.route(owner, FAILED_FEED, retain=True)
        self.assertIsNone(owner.machine_errors.current)
        self.route(owner, FAILED_FEED)
        self.assertEqual(owner.machine_errors.current["code"], 10107)

    def test_alert_is_forgotten_when_printer_changes(self):
        """L’alerte de l’ancienne imprimante ne reste pas affichée sur la nouvelle."""
        owner = adapter.Engine()
        owner.printer = SimpleNamespace(key="fixture-device", id=7)
        self.route(owner, FAILED_FEED)
        owner.printer = SimpleNamespace(key="fixture-other", id=8)
        self.route(
            owner,
            {"type": "status", "action": "workReport", "code": 200},
            TOPIC.replace("fixture-device", "fixture-other"),
        )
        self.assertIsNone(owner.machine_errors.current)

    async def test_dismiss_route_closes_only_displayed_code(self):
        """La fermeture est locale : un code invalide est refusé, un autre code ne ferme rien."""
        owner = adapter.Engine()
        owner.machine_errors.observe(FAILED_FEED)
        with patch.object(adapter, "engine", owner):
            for body in ({"code": "10107"}, {"code": True}, {}):
                with patch.object(adapter, "json_object", new=AsyncMock(return_value=body)):
                    with self.assertRaises(ValueError):
                        await adapter.machine_error_dismiss(None)
            with patch.object(adapter, "json_object", new=AsyncMock(return_value={"code": 11519})):
                response = await adapter.machine_error_dismiss(None)
            self.assertFalse(json.loads(response.text)["dismissed"])
            with patch.object(adapter, "json_object", new=AsyncMock(return_value={"code": 10107})):
                response = await adapter.machine_error_dismiss(None)
        self.assertTrue(json.loads(response.text)["dismissed"])
        self.assertIsNone(owner.machine_errors.current)


if __name__ == "__main__":
    unittest.main()
