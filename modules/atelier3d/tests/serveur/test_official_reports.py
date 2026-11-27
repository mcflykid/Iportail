"""Lecture des températures et ventilateurs alignée sur l'atelier officiel du slicer.

L'atelier d'Anycubic Slicer Next (voir docs/protocole/REFERENCE-ATELIER-OFFICIEL.md) lit les rapports
`tempature`, `fan` et `print/update` dès que leur code vaut 0 ou 200, quels que soient
`action` et `state`. Ces tests utilisent des rapports synthétiques, sans transport réel.
"""

import unittest
from unittest.mock import Mock

from anycubic_cloud_api.data_models.consumable import AnycubicConsumableData as Data
from anycubic.printer import CloudPrinter
from anycubic_cloud_api.data_models.printer_properties import AnycubicMachineParameter
from anycubic.project import CloudProject
from anycubic_cloud_api.exceptions.exceptions import AnycubicMQTTUnknownUpdate
from imprimante.measurement_freshness import Measurements


def _printer():
    """Imprimante S1 fictive avec mesures et projet connus."""
    printer = CloudPrinter(
        api_parent=Mock(),
        machine_type=20025,
        machine_name="Anycubic Kobra S1",
        id=1,
        device_status=1,
        ignore_init_errors=True,
    )
    printer._parameter = AnycubicMachineParameter(curr_hotbed_temp=20, curr_nozzle_temp=21)
    printer._latest_project = CloudProject(
        api_parent=Mock(),
        id=7,
        taskid=7,
        gcode_id=2,
        estimate=0,
        progress=10,
        status=1,
        create_time=0,
        gcode_name="fixture.gcode",
    )
    printer._latest_project.update_target_temps(60, 200)
    return printer


def _report(kind, action, state, data, code=200):
    """Rapport MQTT synthétique au format du fournisseur."""
    return Data({"type": kind, "action": action, "state": state, "code": code, "data": data})


class OfficialTemperatureReports(unittest.TestCase):
    """Les mesures ne sont plus perdues quand action ou état diffèrent de « auto/done »."""

    def test_any_action_updates_current_and_target_temps(self):
        """Une réponse de consultation porte les mêmes mesures qu'un envoi automatique."""
        p = _printer()
        p._process_mqtt_update_temperature(
            "query",
            "success",
            _report(
                "tempature",
                "query",
                "success",
                {
                    "taskid": "7",
                    "curr_hotbed_temp": 58,
                    "curr_nozzle_temp": 199,
                    "target_hotbed_temp": 60,
                    "target_nozzle_temp": 210,
                },
            ),
        )
        self.assertEqual((p.parameter.curr_hotbed_temp, p.parameter.curr_nozzle_temp), (58, 199))
        self.assertEqual(p.latest_project_target_nozzle_temp, 210)

    def test_partial_report_keeps_the_other_measure(self):
        """Une mesure absente garde sa dernière valeur au lieu de faire échouer le rapport."""
        p = _printer()
        p._process_mqtt_update_temperature(
            "auto", "done", _report("tempature", "auto", "done", {"curr_nozzle_temp": 150})
        )
        self.assertEqual((p.parameter.curr_hotbed_temp, p.parameter.curr_nozzle_temp), (20, 150))
        self.assertEqual(p.latest_project_target_hotbed_temp, 60)

    def test_zero_target_from_machine_is_read_as_zero(self):
        """Une consigne à 0 envoyée par la machine reste 0, distincte d'une consigne absente (#469, #449)."""
        p = _printer()
        p._process_mqtt_update_temperature(
            "auto",
            "done",
            _report(
                "tempature",
                "auto",
                "done",
                {"curr_nozzle_temp": 30, "target_hotbed_temp": 0, "target_nozzle_temp": 0},
            ),
        )
        self.assertEqual(p.latest_project_target_hotbed_temp, 0)
        self.assertEqual(p.latest_project_target_nozzle_temp, 0)
        p._process_mqtt_update_temperature(
            "auto", "done", _report("tempature", "auto", "done", {"curr_nozzle_temp": 29})
        )
        self.assertEqual(p.latest_project_target_nozzle_temp, 0)

    def test_failed_report_is_rejected(self):
        """Un code d'erreur ne devient jamais une mesure."""
        p = _printer()
        with self.assertRaises(AnycubicMQTTUnknownUpdate):
            p._process_mqtt_update_temperature(
                "auto",
                "done",
                _report("tempature", "auto", "done", {"curr_nozzle_temp": 999}, code=500),
            )
        self.assertEqual(p.parameter.curr_nozzle_temp, 21)


class OfficialFanReports(unittest.TestCase):
    """Les ventilateurs suivent la règle de l'atelier : code réussi, arrondi supérieur."""

    def test_any_action_and_rounding_up(self):
        """Une valeur décimale est arrondie au supérieur, comme dans l'atelier officiel."""
        p = _printer()
        p._process_mqtt_update_fan(
            "set",
            "done",
            _report("fan", "set", "done", {"fan_speed_pct": 29.4, "box_fan_level": 40}),
        )
        self.assertEqual(p.latest_project_fan_speed_pct, 30)
        self.assertEqual(p.box_fan_level, 40)


class RealS1Reports(unittest.TestCase):
    """Rapports relevés sur la Kobra S1 le 19/11/2026, rejoués sans imprimante (#469, #558).

    Forme partielle : le relevé ne donne ni `action` ni `state` des rapports de ventilateurs, ni
    le reste de leur `data`. Seuls les champs `aux_fan_speed_pct` et `box_fan_level` de la
    règle de lecture sont repris ; l'action « report » et l'état « done » sont des valeurs de
    test, que la lecture ignore (voir plus haut).
    """

    TOPIC = "anycubic/anycubicCloud/v1/printer/public/20025/fixture-device/report"

    def apply(self, printer, payload):
        """Livre un rapport au modèle de l'imprimante, par le même point d'entrée que le MQTT."""
        printer.process_mqtt_update(self.TOPIC, Data(payload))

    def test_work_report_busy_then_free(self):
        """`status/workReport` busy rend la machine occupée, puis free la rend disponible."""
        p = _printer()
        self.apply(p, {"type": "status", "action": "workReport", "state": "busy"})
        self.assertTrue(p.is_busy)
        self.assertFalse(p.is_available)
        self.apply(p, {"type": "status", "action": "workReport", "state": "free"})
        self.assertFalse(p.is_busy)
        self.assertTrue(p.is_available)

    def fan(self, printer, field, value):
        """Rapport de ventilateur ne portant qu'un champ, forme partielle décrite plus haut."""
        self.apply(
            printer, {"type": "fan", "action": "report", "state": "done", "data": {field: value}}
        )

    def test_auxiliary_and_circulation_fans_at_50_then_0(self):
        """Chaque ventilateur renvoyé à 50 % puis 0 % est lu, sans modifier l'autre."""
        p = _printer()
        self.assertIsNone(p.aux_fan_speed_pct, "avant tout rapport : non relevé")
        self.assertIsNone(p.box_fan_level)
        self.fan(p, "aux_fan_speed_pct", 50)
        self.assertEqual(p.aux_fan_speed_pct, 50)
        self.assertIsNone(p.box_fan_level)
        self.fan(p, "aux_fan_speed_pct", 0)
        self.assertEqual(p.aux_fan_speed_pct, 0)
        self.fan(p, "box_fan_level", 50)
        self.assertEqual(p.box_fan_level, 50)
        self.assertEqual(p.aux_fan_speed_pct, 0)
        self.fan(p, "box_fan_level", 0)
        self.assertEqual(p.box_fan_level, 0)


class OfficialPrintUpdates(unittest.TestCase):
    """Un « print/update » hors état « updated » transmet ses mesures sans changer la tâche."""

    def test_update_report_applies_measures_only(self):
        """Températures à la racine, consignes et ventilateurs dans settings."""
        p = _printer()
        status = p.latest_project_print_status
        p._process_mqtt_update_print(
            "update",
            "done",
            _report(
                "print",
                "update",
                "done",
                {
                    "taskid": "7",
                    "curr_hotbed_temp": 61,
                    "curr_nozzle_temp": 205,
                    "settings": {
                        "target_nozzle_temp": 215,
                        "fan_speed_pct": 80,
                        "print_speed_mode": 2,
                    },
                },
            ),
        )
        self.assertEqual((p.parameter.curr_hotbed_temp, p.parameter.curr_nozzle_temp), (61, 205))
        self.assertEqual(p.latest_project_target_nozzle_temp, 215)
        self.assertEqual(p.latest_project_target_hotbed_temp, 60)
        self.assertEqual(p.latest_project_fan_speed_pct, 80)
        self.assertEqual(p.latest_project_print_status, status)


class OfficialFreshness(unittest.TestCase):
    """La fraîcheur des mesures suit la même règle que leur lecture."""

    def test_measures_from_other_actions_are_fresh(self):
        """Un rapport de consultation réussi rafraîchit la mesure ; un échec non."""
        store = Measurements(clock=lambda: 100.0)
        store.mqtt(
            {"type": "tempature", "action": "query", "code": 0, "data": {"curr_nozzle_temp": 190}},
            None,
        )
        store.mqtt(
            {"type": "fan", "action": "auto", "code": 500, "data": {"fan_speed_pct": 50}}, None
        )
        self.assertIn("curr_nozzle_temp", store._rows)
        self.assertNotIn("fan_speed_pct", store._rows)


if __name__ == "__main__":
    unittest.main()
