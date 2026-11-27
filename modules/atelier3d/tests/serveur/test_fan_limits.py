"""Limites de ventilateur annoncées par /v2/project/info, sur données fictives (#486)."""

import unittest
from types import SimpleNamespace
from unittest.mock import AsyncMock

from anycubic.project import CloudProject
from imprimante.idle_controls import print_limits
from imprimante.printer_commands import execute_command


def make_project():
    """Projet fictif minimal, sans parent API réel."""
    return CloudProject(
        api_parent=SimpleNamespace(),
        id=42,
        taskid=43,
        gcode_id=7,
        estimate=0,
        progress=10,
        status=1,
        create_time=1,
        gcode_name="fixture.gcode",
        print_status=1,
    )


def project_info(**fans):
    """Réponse fictive : les limites de ventilateur à la racine, comme les lit l’atelier officiel."""
    return {
        "temp": {"limit": {"hotbed_temp_limit": [45, 120], "nozzle_temp_limit": [185, 320]}},
        **fans,
    }


class FanLimits(unittest.IsolatedAsyncioTestCase):
    """Les limites annoncées bornent la commande ; sans elles, l’échelle 0–100 reste la règle."""

    def target(self, project):
        """Imprimante en impression avec le projet fictif ; l’envoi est une doublure."""
        printer = SimpleNamespace(
            connected_ace_units=0, latest_project=project, latest_project_print_in_progress=True
        )
        api = SimpleNamespace(_send_order_change_print_settings=AsyncMock(return_value="accepted"))
        return SimpleNamespace(printer=printer, api=api), api

    def test_announced_pairs_are_exposed(self):
        """Les trois paires valides deviennent des limites ; une forme inconnue est ignorée."""
        project = make_project()
        project.update_extra_data(
            project_info(fan_limit=[0, 100], aux_fan_limit=[10, 80], box_fan_limit=[0, 60])
        )
        limits = print_limits(project)
        self.assertEqual(limits["fan_speed_pct"], [0, 100])
        self.assertEqual(limits["aux_fan_speed_pct"], [10, 80])
        self.assertEqual(limits["box_fan_level"], [0, 60])
        for value in (None, [], [50], [0, 150], [60, 10], ["0", "100"], 100, {"max": 80}):
            with self.subTest(value=value):
                project.update_extra_data(project_info(box_fan_limit=value))
                self.assertNotIn("box_fan_level", print_limits(project))

    async def test_value_outside_announced_limit_is_not_sent(self):
        """Une vitesse au-delà du maximum annoncé est refusée avant tout envoi."""
        project = make_project()
        project.update_extra_data(project_info(box_fan_limit=[0, 60]))
        target, api = self.target(project)
        with self.assertRaisesRegex(ValueError, "entre 0 et 60"):
            await execute_command(target, "settings", {"box_fan_level": 61})
        api._send_order_change_print_settings.assert_not_awaited()
        await execute_command(target, "settings", {"box_fan_level": 60})
        _, settings = api._send_order_change_print_settings.await_args.args
        self.assertEqual(settings.settings_data, {"box_fan_level": 60})

    async def test_without_announced_limit_zero_to_hundred_applies(self):
        """Sans limite annoncée, 100 passe et 101 est refusé, comme avant."""
        project = make_project()
        project.update_extra_data(project_info())
        target, api = self.target(project)
        with self.assertRaisesRegex(ValueError, "entre 0 et 100"):
            await execute_command(target, "settings", {"fan_speed_pct": 101})
        await execute_command(target, "settings", {"fan_speed_pct": 100})
        api._send_order_change_print_settings.assert_awaited_once()
