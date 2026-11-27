"""Historique : l’impression en cours absente de printHistory est ajoutée depuis getProjects (#504)."""

import unittest
from types import SimpleNamespace
from unittest.mock import AsyncMock

from anycubic.cloud_extras import CloudExtras


class CurrentPrintTests(unittest.IsolatedAsyncioTestCase):
    """Réponses synthétiques du cloud ; aucun réseau ni appareil."""

    def setUp(self):
        """Installe uniquement des doubles du transport et de l’imprimante."""
        self.engine = SimpleNamespace(
            printer=SimpleNamespace(id=7, name="S1 fictive"), api=object()
        )
        self.extras = CloudExtras(self.engine)
        self.finished = {
            "printer_id": 7,
            "task_id": 8,
            "print_status": 2,
            "start_time": 1000,
            "end_time": 1600,
            "task_name": "terminée",
        }
        self.running = {
            "printer_id": 7,
            "taskid": 9,
            "print_status": 1,
            "create_time": 2000,
            "gcode_name": "en cours",
            "progress": 40,
        }

    async def test_running_project_missing_from_history_comes_first(self):
        """Une tâche en cours connue de getProjects apparaît en tête, marquée en cours."""
        self.extras.api = AsyncMock(side_effect=[[self.finished], [self.running]])
        items = (await self.extras.task_list(1))["items"]
        self.assertEqual([item["name"] for item in items], ["en cours", "terminée"])
        self.assertEqual(items[0]["status"], "Impression en cours")
        self.assertEqual(items[0]["progress"], 40)

    async def test_running_project_is_never_duplicated(self):
        """Si printHistory liste déjà la tâche, elle n’apparaît qu’une fois."""
        listed = {**self.running, "task_id": 9}
        self.extras.api = AsyncMock(side_effect=[[listed, self.finished], [self.running]])
        items = (await self.extras.task_list(1))["items"]
        self.assertEqual([item["name"] for item in items], ["en cours", "terminée"])

    async def test_only_first_page_running_and_allowed_printer(self):
        """Pas d’ajout en page 2, ni pour une tâche finie, ni pour une autre machine."""
        others = [
            {**self.running, "print_status": 2},
            {**self.running, "printer_id": 99, "taskid": 10},
        ]
        self.extras.api = AsyncMock(side_effect=[[self.finished], others])
        self.assertEqual(len((await self.extras.task_list(1))["items"]), 1)
        self.extras.api = AsyncMock(side_effect=[[self.finished], [self.running]])
        self.assertEqual(len((await self.extras.task_list(2))["items"]), 1)
