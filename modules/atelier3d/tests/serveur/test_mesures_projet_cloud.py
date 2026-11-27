"""Consignes et ventilateur pièce lus dans /v2/project/info, sur données fictives (#464)."""

import importlib.util
import pathlib
import time
import unittest
from types import SimpleNamespace
from unittest.mock import AsyncMock, patch

from imprimante.measurement_freshness import Measurements

spec = importlib.util.spec_from_file_location(
    "adapter_mesures", pathlib.Path(__file__).resolve().parents[2] / "serveur" / "server.py"
)
adapter = importlib.util.module_from_spec(spec)
spec.loader.exec_module(adapter)

PROJET = {
    "temp": {"target_nozzle_temp": 205, "target_hotbed_temp": 55},
    "fan_speed_pct": 100,
    "aux_fan_speed_pct": 60,
    "box_fan_level": 60,
}


class MesuresProjetCloudTests(unittest.TestCase):
    """La réponse du projet date les consignes sans rajeunir les champs qu’elle n’apporte pas."""

    def test_project_info_dates_targets_and_part_fan_only(self):
        """Seuls temp.target_* et fan_speed_pct, lus par l’atelier officiel, deviennent Cloud."""
        clock = [10]
        store = Measurements(clock=lambda: clock[0])
        store.cloud_project(PROJET)
        clock[0] = 40
        for key, value in (
            ("target_nozzle_temp", 205),
            ("target_hotbed_temp", 55),
            ("fan_speed_pct", 100),
        ):
            self.assertEqual(
                store.view(key, None, displayed=value),
                {"state": "fresh", "age_s": 30, "source": "cloud"},
            )
        for key in ("aux_fan_speed_pct", "box_fan_level"):
            self.assertEqual(store.view(key, None, displayed=60), {"state": "missing"})

    def test_partial_or_invalid_project_info_does_not_refresh(self):
        """Champ absent, nul, texte ou hors bornes : rien n’est enregistré."""
        store = Measurements(clock=lambda: 5)
        store.cloud_project({"temp": {"target_nozzle_temp": None, "target_hotbed_temp": "55"}})
        store.cloud_project({"fan_speed_pct": 140})
        store.cloud_project(None)
        store.cloud_project({"temp": [205]})
        for key in ("target_nozzle_temp", "target_hotbed_temp", "fan_speed_pct"):
            self.assertEqual(store.view(key, None), {"state": "missing"})
        store.cloud_project({"temp": {"target_hotbed_temp": 0}})
        self.assertEqual(store.view("target_hotbed_temp", None, displayed=0)["source"], "cloud")

    def test_cloud_value_does_not_vouch_for_another_mqtt_value(self):
        """Une valeur Cloud différente ne rajeunit pas la valeur MQTT affichée."""
        clock = [0]
        epoch = object()
        store = Measurements(clock=lambda: clock[0])
        store.mqtt({"type": "fan", "data": {"fan_speed_pct": 80}}, epoch)
        clock[0] = 600
        store.cloud_project({"fan_speed_pct": 100})
        self.assertEqual(
            store.view("fan_speed_pct", epoch, displayed=80),
            {"state": "stale", "age_s": 600, "source": "mqtt"},
        )

    def test_unchanged_counts_from_first_reading_of_the_value(self):
        """Une même valeur reçue à nouveau garde sa date de départ ; un changement la remet à zéro."""
        clock = [100]
        epoch = object()
        store = Measurements(clock=lambda: clock[0])
        store.mqtt({"type": "fan", "data": {"fan_speed_pct": 100}}, epoch)
        clock[0] = 160
        store.cloud_project(PROJET)
        clock[0] = 220
        store.cloud_project(PROJET)
        self.assertEqual(store.unchanged("fan_speed_pct", 100, epoch), 120)
        self.assertEqual(store.view("fan_speed_pct", epoch, displayed=100)["age_s"], 0)
        self.assertIsNone(store.unchanged("fan_speed_pct", 90, epoch))
        self.assertIsNone(store.unchanged("fan_speed_pct", None, epoch))
        self.assertIsNone(store.unchanged("aux_fan_speed_pct", 60, epoch))
        clock[0] = 300
        store.cloud_project({"fan_speed_pct": 90})
        store.mqtt({"type": "fan", "data": {"fan_speed_pct": 90}}, epoch)
        clock[0] = 310
        self.assertEqual(store.unchanged("fan_speed_pct", 90, epoch), 10)
        # L’ancienne valeur n’est plus relevée par aucune source.
        self.assertIsNone(store.unchanged("fan_speed_pct", 100, epoch))

    def test_change_seen_by_cloud_restarts_despite_old_mqtt_row(self):
        """MQTT se tait pendant l’impression : son ancienne ligne ne couvre pas un aller-retour Cloud."""
        clock = [0]
        epoch = object()
        store = Measurements(clock=lambda: clock[0])
        store.mqtt({"type": "fan", "data": {"fan_speed_pct": 100}}, epoch)
        clock[0] = 300
        store.cloud_project({"fan_speed_pct": 90})
        clock[0] = 600
        store.cloud_project({"fan_speed_pct": 100})
        clock[0] = 660
        self.assertEqual(store.unchanged("fan_speed_pct", 100, epoch), 60)
        self.assertIsNone(store.unchanged("fan_speed_pct", 90, epoch))

    def test_project_info_keeps_its_reception_time(self):
        """Une réponse consommée plus tard reste datée de sa réception."""
        clock = [500]
        store = Measurements(clock=lambda: clock[0])
        store.cloud_project({"fan_speed_pct": 100}, 440)
        self.assertEqual(store.view("fan_speed_pct", None, displayed=100)["age_s"], 60)
        self.assertEqual(store.unchanged("fan_speed_pct", 100, None), 60)


class InchangeNouvelleSessionTests(unittest.TestCase):
    """« Inchangé depuis » ne franchit pas une coupure MQTT (#602), sur données fictives."""

    def test_new_session_hides_then_restarts_the_duration(self):
        """Coupure puis nouvelle session : rien tant qu’un rapport neuf n’a pas confirmé la valeur."""
        clock = [0]
        first, second = object(), object()
        store = Measurements(clock=lambda: clock[0])
        store.mqtt({"type": "fan", "data": {"aux_fan_speed_pct": 60}}, first)
        clock[0] = 300
        store.mqtt({"type": "fan", "data": {"aux_fan_speed_pct": 60}}, first)
        self.assertEqual(store.unchanged("aux_fan_speed_pct", 60, first), 300)
        # Coupure : la valeur a pu changer puis revenir sans être vue.
        clock[0] = 600
        self.assertIsNone(store.unchanged("aux_fan_speed_pct", 60, None))
        # Nouvelle session ouverte, aucun rapport encore : l’ancienne durée n’est pas reprise.
        self.assertIsNone(store.unchanged("aux_fan_speed_pct", 60, second))
        clock[0] = 900
        store.mqtt({"type": "fan", "data": {"aux_fan_speed_pct": 60}}, second)
        clock[0] = 960
        self.assertEqual(store.unchanged("aux_fan_speed_pct", 60, second), 60)
        # Un rapport tardif de l’ancienne session ne rallonge pas la durée.
        self.assertIsNone(store.unchanged("aux_fan_speed_pct", 60, first))

    def test_cloud_during_the_cut_does_not_carry_the_old_session(self):
        """Le Cloud confirme la même valeur pendant la coupure : la nouvelle session repart quand même."""
        clock = [0]
        first, second = object(), object()
        store = Measurements(clock=lambda: clock[0])
        store.mqtt({"type": "fan", "data": {"fan_speed_pct": 100}}, first)
        for minute in range(1, 6):
            clock[0] = minute * 60
            store.cloud_project({"fan_speed_pct": 100})
        self.assertIsNone(store.unchanged("fan_speed_pct", 100, second))
        store.mqtt({"type": "fan", "data": {"fan_speed_pct": 100}}, second)
        clock[0] = 330
        self.assertEqual(store.unchanged("fan_speed_pct", 100, second), 30)

    def test_change_seen_by_cloud_during_the_cut_is_kept(self):
        """Un changement daté par le Cloud pendant la coupure reste le point de départ."""
        clock = [0]
        first, second = object(), object()
        store = Measurements(clock=lambda: clock[0])
        store.mqtt({"type": "fan", "data": {"fan_speed_pct": 100}}, first)
        clock[0] = 120
        store.cloud_project({"fan_speed_pct": 80})
        clock[0] = 180
        self.assertEqual(store.unchanged("fan_speed_pct", 80, None), 60)
        store.mqtt({"type": "fan", "data": {"fan_speed_pct": 80}}, second)
        clock[0] = 240
        self.assertEqual(store.unchanged("fan_speed_pct", 80, second), 120)

    def test_cloud_only_values_keep_their_duration_without_mqtt(self):
        """Sans session MQTT, une valeur relevée par le seul Cloud garde sa durée."""
        clock = [0]
        store = Measurements(clock=lambda: clock[0])
        store.cloud_project({"print_speed_mode": 2})
        clock[0] = 90
        store.cloud_project({"print_speed_mode": 2})
        self.assertEqual(store.unchanged("print_speed_mode", 2, None), 90)

    def test_snapshot_hides_duration_after_reconnection(self):
        """L’état transmis à l’interface n’affiche plus la durée de l’ancienne session."""
        clock = [0]
        first = object()
        engine = adapter.Engine()
        engine.measurements = Measurements(clock=lambda: clock[0])
        engine.printer = SimpleNamespace(
            current_print_speed_mode=2,
            printer_online=True,
            multi_color_box=[],
            is_available=True,
        )
        client = SimpleNamespace(is_connected=lambda: True)
        engine.api = SimpleNamespace(measurement_epoch=first, _mqtt_client=client)
        engine.measurements.mqtt(
            {"type": "print", "action": "update", "data": {"settings": {"print_speed_mode": 2}}},
            first,
        )
        clock[0] = 60
        unchanged = engine.snapshot()["printer"]["measurement_unchanged_s"]
        self.assertEqual(unchanged["print_speed_mode"], 60)
        client.is_connected = lambda: False
        unchanged = engine.snapshot()["printer"]["measurement_unchanged_s"]
        self.assertIsNone(unchanged["print_speed_mode"])
        # Reconnexion : nouvelle session, la valeur affichée n’est pas encore confirmée.
        client.is_connected = lambda: True
        engine.api.measurement_epoch = object()
        unchanged = engine.snapshot()["printer"]["measurement_unchanged_s"]
        self.assertIsNone(unchanged["print_speed_mode"])


# Régime relevé le 15/11 pendant une impression : print/start/printing environ toutes les 60 s,
# sans consigne, ventilateur ni mode de vitesse (forme fictive, aucune valeur réelle).
RAPPORT_EN_COURS = {
    "type": "print",
    "action": "start",
    "state": "printing",
    "data": {"taskid": 7, "progress": 80},
}


class ModeDeVitesseTests(unittest.TestCase):
    """Le mode de vitesse suit la même règle que les consignes : daté par la source qui le porte."""

    def test_project_info_dates_speed_mode_as_cloud(self):
        """print_speed_mode à la racine de /v2/project/info devient une mesure Cloud datée."""
        clock = [10]
        store = Measurements(clock=lambda: clock[0])
        store.cloud_project({**PROJET, "print_speed_mode": 2})
        clock[0] = 40
        self.assertEqual(
            store.view("print_speed_mode", None, displayed=2),
            {"state": "fresh", "age_s": 30, "source": "cloud"},
        )

    def test_absent_text_or_out_of_range_speed_mode_is_ignored(self):
        """Champ absent, texte ou hors bornes : aucun âge n’est inventé."""
        store = Measurements(clock=lambda: 5)
        for value in (None, "2", 11, -1, True):
            store.cloud_project({"print_speed_mode": value})
        store.cloud_project(PROJET)
        self.assertEqual(store.view("print_speed_mode", None), {"state": "missing"})

    def test_mqtt_settings_date_speed_mode_and_silent_reports_do_not(self):
        """print/update le date en MQTT ; print/start/printing sans le champ ne le rajeunit pas."""
        clock = [0]
        epoch = object()
        store = Measurements(clock=lambda: clock[0])
        store.mqtt(
            {"type": "print", "action": "update", "data": {"settings": {"print_speed_mode": 2}}},
            epoch,
        )
        for minute in range(1, 15):
            clock[0] = minute * 60
            store.mqtt(RAPPORT_EN_COURS, epoch)
        self.assertEqual(
            store.view("print_speed_mode", epoch, displayed=2),
            {"state": "stale", "age_s": 840, "source": "mqtt"},
        )
        self.assertEqual(store.unchanged("print_speed_mode", 2, epoch), 840)

    def test_cloud_keeps_silent_values_current_during_printing(self):
        """MQTT se tait en régime établi : chaque relevé du projet rafraîchit les valeurs inchangées."""
        clock = [0]
        epoch = object()
        store = Measurements(clock=lambda: clock[0])
        store.mqtt(
            {
                "type": "print",
                "action": "update",
                "data": {
                    "settings": {
                        "target_nozzle_temp": 205,
                        "target_hotbed_temp": 55,
                        "fan_speed_pct": 100,
                        "aux_fan_speed_pct": 60,
                        "box_fan_level": 60,
                        "print_speed_mode": 2,
                    }
                },
            },
            epoch,
        )
        for minute in range(1, 15):
            clock[0] = minute * 60
            store.mqtt(RAPPORT_EN_COURS, epoch)
            store.cloud_project({**PROJET, "print_speed_mode": 2})
        clock[0] += 5
        for key, value in (
            ("target_nozzle_temp", 205),
            ("target_hotbed_temp", 55),
            ("fan_speed_pct", 100),
            ("print_speed_mode", 2),
        ):
            self.assertEqual(
                store.view(key, epoch, displayed=value),
                {"state": "fresh", "age_s": 5, "source": "cloud"},
            )
            self.assertEqual(store.unchanged(key, value, epoch), 845)
        # Non lus par l’atelier officiel dans project/info : ils restent MQTT, anciens mais connus.
        for key in ("aux_fan_speed_pct", "box_fan_level"):
            self.assertEqual(
                store.view(key, epoch, displayed=60),
                {"state": "stale", "age_s": 845, "source": "mqtt"},
            )
            self.assertEqual(store.unchanged(key, 60, epoch), 845)

    def test_snapshot_exposes_speed_mode_freshness(self):
        """L’état transmis à l’interface porte le mode, sa provenance et sa durée sans changement."""
        clock = [100]
        engine = adapter.Engine()
        engine.measurements = Measurements(clock=lambda: clock[0])
        engine.printer = SimpleNamespace(
            current_print_speed_mode=2,
            printer_online=True,
            multi_color_box=[],
            is_available=True,
        )
        engine.api = SimpleNamespace()
        engine.measurements.cloud_project({"print_speed_mode": 2})
        clock[0] = 130
        printer = engine.snapshot()["printer"]
        self.assertEqual(printer["print_speed_mode"], 2)
        self.assertEqual(
            printer["measurement_freshness"]["print_speed_mode"],
            {"state": "fresh", "age_s": 30, "source": "cloud"},
        )
        self.assertEqual(printer["measurement_unchanged_s"]["print_speed_mode"], 30)


class MoteurProjetCloudTests(unittest.IsolatedAsyncioTestCase):
    """Le moteur ne date que la réponse du projet en cours, reçue pendant ce relevé."""

    async def asyncSetUp(self):
        """Prépare une machine fictive dont le relevé renvoie une réponse de projet."""
        self.e = adapter.Engine()
        self.project = SimpleNamespace(id=7, print_in_progress=True)
        self.e.api = SimpleNamespace(project_info_received={})

        async def update(include_details=False):
            self.e.api.project_info_received["7"] = (dict(PROJET), time.monotonic())
            return {}

        self.e.printer = SimpleNamespace(
            latest_project=self.project, update_info_from_api=AsyncMock(side_effect=update)
        )

    async def test_running_project_is_recorded_and_consumed(self):
        """La réponse sert une fois : un relevé suivant sans réponse ne la réutilise pas."""
        await self.e.refresh_printer_details()
        self.assertEqual(
            self.e.measurements.view("target_nozzle_temp", None, displayed=205)["source"], "cloud"
        )
        self.assertEqual(self.e.api.project_info_received, {})

    async def test_finished_project_does_not_describe_the_machine(self):
        """Hors impression, les consignes du dernier projet ne sont pas des mesures."""
        self.project.print_in_progress = False
        await self.e.refresh_printer_details()
        self.assertEqual(self.e.measurements.view("target_nozzle_temp", None), {"state": "missing"})

    async def test_api_keeps_only_recent_project_responses(self):
        """L’historique lit d’anciens projets : la mémoire des réponses reste bornée."""
        api = object.__new__(adapter.CloudPageAPI)
        with patch.object(
            adapter.AnycubicMQTTAPI,
            "project_info_for_id",
            AsyncMock(side_effect=lambda project_id: {"id": project_id}),
        ):
            for project_id in range(12):
                self.assertEqual(await api.project_info_for_id(project_id), {"id": project_id})
            await api.project_info_for_id(5)
        self.assertEqual(len(api.project_info_received), 8)
        self.assertEqual(api.project_info_received["5"][0], {"id": 5})
        self.assertEqual(list(api.project_info_received)[-1], "5")
        self.assertNotIn("0", api.project_info_received)


if __name__ == "__main__":
    unittest.main()
