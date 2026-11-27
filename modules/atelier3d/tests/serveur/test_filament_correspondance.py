"""Non-régression #478 : un manque de filament n’est attribué qu’à une bobine désignée sans ambiguïté."""

import copy
import importlib.util
import pathlib
import unittest
from types import SimpleNamespace

from imprimante.print_preflight import filament_shortfalls, running_filament_shortfall

spec = importlib.util.spec_from_file_location(
    "adapter", pathlib.Path(__file__).resolve().parents[2] / "serveur" / "server.py"
)
adapter = importlib.util.module_from_spec(spec)
spec.loader.exec_module(adapter)

PLA = {"material_type": "PLA", "filament_used": 200}


def spool(display_slot, material="PLA", color=(0, 0, 0), percent=5, **extra):
    """Bobine fictive chargée, au reste qualifié (5 % de 1 kg = 50 g par défaut)."""
    return {
        "local_slot": (display_slot - 1) % 4 + 1,
        "display_slot": display_slot,
        "spool_loaded": True,
        "material_type": material,
        "color": list(color),
        "remaining_percent": percent,
        "remaining_percent_qualified": True,
        **extra,
    }


def running(*boxes, state="printing"):
    """Instantané fictif d’une tâche en cours ; chaque boîtier est (emplacement engagé, bobines)."""
    return {
        "job_state": state,
        "job_progress": 40,
        "printer_online": True,
        "boxes": [{"loaded_slot": loaded, "spools": spools} for loaded, spools in boxes],
    }


class RunningShortfallAttributionTests(unittest.TestCase):
    """Pendant l’impression, seul l’emplacement engagé par l’ACE désigne la bobine."""

    def test_second_ace_gets_the_alert_on_its_own_engaged_slot(self):
        """Avec deux ACE, l’alerte vise l’emplacement engagé du 2ᵉ boîtier, pas le même rang du 1ᵉʳ."""
        first = [spool(1, percent=100), spool(2, percent=100)]
        second = [spool(5), spool(6, percent=100)]
        self.assertEqual(
            running_filament_shortfall(running((None, first), (0, second)), [PLA]),
            [{"slot": 5, "grams": 50, "needed": 200, "relay": []}],
        )

    def test_two_engaged_spools_of_the_same_material_stay_unattributed(self):
        """Deux bobines identiques engagées dans deux ACE : aucune n’est choisie à la place de l’autre."""
        snapshot = running((0, [spool(1)]), (0, [spool(5)]))
        self.assertEqual(running_filament_shortfall(snapshot, [PLA]), [])

    def test_changing_the_engaged_slot_moves_the_estimate_to_that_spool(self):
        """Un changement de case engagée déplace l’estimation sans modifier les restes."""
        spools = [spool(1, percent=5), spool(2, percent=5)]
        snapshot = running((0, spools))
        self.assertEqual(
            running_filament_shortfall(snapshot, [PLA]),
            [{"slot": 1, "grams": 50, "needed": 200, "relay": []}],
        )

        snapshot["boxes"][0]["loaded_slot"] = 1
        self.assertEqual(
            running_filament_shortfall(snapshot, [PLA]),
            [{"slot": 2, "grams": 50, "needed": 200, "relay": []}],
        )
        self.assertEqual([entry["remaining_percent"] for entry in spools], [5, 5])

    def test_a_different_material_is_never_used_as_a_substitute(self):
        """Bobine engagée d’un autre matériau : pas d’alerte, même si une bobine PLA attend ailleurs."""
        snapshot = running((1, [spool(1), spool(2, material="PETG")]))
        self.assertEqual(running_filament_shortfall(snapshot, [PLA]), [])

    def test_colour_alone_does_not_designate_a_spool(self):
        """Une bobine de même couleur et matière mais non engagée ne reçoit pas l’alerte."""
        twin = spool(1, color=(255, 0, 0))
        engaged = spool(2, color=(0, 0, 255), percent=100)
        snapshot = running((1, [twin, engaged]))
        self.assertEqual(running_filament_shortfall(snapshot, [PLA]), [])
        snapshot["boxes"][0]["loaded_slot"] = None
        self.assertEqual(running_filament_shortfall(snapshot, [PLA]), [])

    def test_external_spool_or_unknown_engaged_slot_gives_no_alert(self):
        """Bobine externe, `loaded_slot` à -1, absent ou non entier : rien n’est attribué."""
        for loaded in (None, -1, "0", True, 0.0):
            with self.subTest(loaded=loaded):
                snapshot = running((loaded, [spool(1)]))
                self.assertEqual(running_filament_shortfall(snapshot, [PLA]), [])
        self.assertEqual(running_filament_shortfall(running(), [PLA]), [])

    def test_missing_metadata_gives_no_alert(self):
        """Matière, quantité ou liste absentes : l’estimation se tait au lieu de deviner."""
        snapshot = running((0, [spool(1)]))
        for materials in (
            None,
            [],
            [{"filament_used": 200}],
            [{"material_type": "PLA"}],
            [{"material_type": "PLA", "filament_used": 0}],
            [{"material_type": "", "filament_used": 200}],
            ["PLA"],
        ):
            with self.subTest(materials=materials):
                self.assertEqual(running_filament_shortfall(snapshot, materials), [])
        unknown = running((0, [spool(1, percent=None)]))
        self.assertEqual(running_filament_shortfall(unknown, [PLA]), [])
        manual = running((0, [spool(1, remaining_percent_qualified=None)]))
        self.assertEqual(running_filament_shortfall(manual, [PLA]), [])

    def test_no_alert_outside_a_running_job(self):
        """Fin, pause, attente ou machine hors ligne : la bobine changée après la fin n’hérite de rien."""
        for state in ("finished", "paused", "idle", None):
            with self.subTest(state=state):
                snapshot = running((0, [spool(1)]), state=state)
                self.assertEqual(running_filament_shortfall(snapshot, [PLA]), [])
        offline = running((0, [spool(1)]))
        offline["printer_online"] = False
        self.assertEqual(running_filament_shortfall(offline, [PLA]), [])

    def test_estimation_is_repeatable_and_changes_nothing(self):
        """Rejouer la même estimation ne retire aucun gramme : rien n’est déduit d’une bobine."""
        snapshot = running((0, [spool(1)]))
        before = copy.deepcopy(snapshot)
        first = running_filament_shortfall(snapshot, [PLA])
        self.assertEqual(running_filament_shortfall(snapshot, [PLA]), first)
        self.assertEqual(snapshot, before)


class LaunchShortfallRelayTests(unittest.TestCase):
    """Avant le lancement, le relais automatique ne compte que des bobines vraiment équivalentes."""

    def test_relay_needs_same_material_same_colour_same_box_and_auto_feed(self):
        """Un relais d’autre couleur, d’autre matière, d’un autre ACE ou sans relais activé n’est pas compté."""
        short = spool(1, percent=10)
        cases = {
            "même bobine": (spool(2, percent=10), 1, [2]),
            "autre couleur": (spool(2, color=(255, 255, 255), percent=10), 1, []),
            "autre matière": (spool(2, material="PETG", percent=10), 1, []),
            "relais désactivé": (spool(2, percent=10), 0, []),
            "relais inconnu": (spool(2, percent=10), None, []),
            "couleur absente": (spool(2, color=(), percent=10) | {"color": None}, 1, []),
        }
        for name, (candidate, auto_feed, relay) in cases.items():
            with self.subTest(name):
                snapshot = {"boxes": [{"auto_feed": auto_feed, "spools": [short, candidate]}]}
                grams = 200 if relay else 100
                self.assertEqual(
                    filament_shortfalls(snapshot, [1], [250]),
                    [{"slot": 1, "grams": grams, "needed": 250, "relay": relay}],
                )
        other_ace = {
            "boxes": [
                {"auto_feed": 1, "spools": [short]},
                {"auto_feed": 1, "spools": [spool(5, percent=10)]},
            ]
        }
        self.assertEqual(
            filament_shortfalls(other_ace, [1], [250]),
            [{"slot": 1, "grams": 100, "needed": 250, "relay": []}],
        )

    def test_a_relay_spool_is_counted_once_and_never_if_it_prints_itself(self):
        """Deux bobines courtes ne se partagent pas le même relais ; une bobine utilisée n’est pas un relais."""
        spools = [spool(1, percent=10), spool(2, percent=10), spool(3, percent=10)]
        snapshot = {"boxes": [{"auto_feed": 1, "spools": spools}]}
        self.assertEqual(
            filament_shortfalls(snapshot, [1, 2], [250, 250]),
            [
                {"slot": 1, "grams": 200, "needed": 250, "relay": [3]},
                {"slot": 2, "grams": 100, "needed": 250, "relay": []},
            ],
        )

    def test_uncertain_inputs_give_no_estimate(self):
        """Liste de besoins incohérente ou bobine non chargée : aucune bobine vide n’est fabriquée."""
        snapshot = {"boxes": [{"spools": [spool(1, percent=10)]}]}
        for slots, grams in (([1], []), ([1], [250, 10]), ([1], [None]), ([1], [-1]), ([], [])):
            with self.subTest(slots=slots, grams=grams):
                self.assertEqual(filament_shortfalls(snapshot, slots, grams), [])
        unloaded = {"boxes": [{"spools": [spool(1, percent=10, spool_loaded=False)]}]}
        self.assertEqual(filament_shortfalls(unloaded, [1], [250]), [])


class SnapshotShortfallTests(unittest.IsolatedAsyncioTestCase):
    """L’état envoyé au navigateur suit les mêmes règles, quel que soit l’auteur du lancement."""

    async def asyncSetUp(self):
        """Imprimante fictive à deux ACE 2 Pro, tâche PLA lancée hors de l’atelier."""
        self.e = adapter.Engine()
        self.e.api = SimpleNamespace()
        boxes = [
            SimpleNamespace(box_id=0, loaded_slot=None),
            SimpleNamespace(box_id=1, loaded_slot=1),
        ]
        self.e.printer = SimpleNamespace(
            printer_online=True,
            latest_project_print_status="printing",
            latest_project_progress_percentage=30,
            latest_project=SimpleNamespace(
                slice_material_info_list=[{"material_type": "PLA", "filament_used": 120}]
            ),
            multi_color_box=boxes,
            primary_multi_color_box_spool_info_object=[
                {"local_slot": i, "display_slot": i, "spool_loaded": True, "material_type": "PLA"}
                for i in (1, 2)
            ],
            secondary_multi_color_box_spool_info_object=[
                {
                    "local_slot": i,
                    "display_slot": i + 4,
                    "spool_loaded": True,
                    "material_type": "PLA",
                }
                for i in (1, 2)
            ],
        )
        slots = [
            {"index": 0, "status": 5, "edit_status": 0, "consumables_percent": 5},
            {"index": 1, "status": 5, "edit_status": 0, "consumables_percent": 5},
        ]
        self.e.raw_info = {
            "multi_color_box_version": [
                {"box_id": 0, "box_name": "ACE 2 Pro"},
                {"box_id": 1, "box_name": "ACE 2 Pro"},
            ],
            "multi_color_box": [{"id": 0, "slots": slots}, {"id": 1, "slots": slots}],
        }

    async def test_alert_follows_the_engaged_slot_and_disappears_after_the_end(self):
        """Aucun suivi de lancement n’est requis ; après la fin, ni alerte ni reste figé, sans cumul."""
        printer = self.e.snapshot()["printer"]
        self.assertEqual(
            printer["filament_shortfalls"],
            [{"slot": 6, "grams": 50, "needed": 120, "relay": []}],
        )
        self.assertEqual(
            self.e.snapshot()["printer"]["filament_shortfalls"], printer["filament_shortfalls"]
        )
        self.e.printer.latest_project_print_status = "finished"
        printer = self.e.snapshot()["printer"]
        self.assertEqual(printer["filament_shortfalls"], [])
        remaining = [s["remaining_percent"] for box in printer["boxes"] for s in box["spools"]]
        self.assertEqual(remaining, [5, 5, 5, 5])
        frozen = [s["remaining_percent_frozen"] for box in printer["boxes"] for s in box["spools"]]
        self.assertEqual(frozen, [False] * 4)

    async def test_both_aces_engaged_leave_the_alert_unattributed(self):
        """Deux ACE annonçant chacun une bobine PLA engagée : l’atelier ne choisit pas."""
        self.e.printer.multi_color_box[0].loaded_slot = 0
        self.assertEqual(self.e.snapshot()["printer"]["filament_shortfalls"], [])


if __name__ == "__main__":
    unittest.main()
