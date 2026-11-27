"""Vitesse d’impression : la valeur rapportée par la machine passe avant le réglage du fichier (#479).

Le Cloud donne le catalogue des noms de modes et le réglage du projet (`/v2/project/info`) ;
la machine rapporte le mode et le pourcentage courants dans `print/update` (`settings`).
Rapports et réponses fictifs, sans transport réel ni imprimante.
"""

import unittest
from unittest.mock import Mock

from anycubic.printer import CloudPrinter
from anycubic.project import CloudProject
from anycubic_cloud_api.data_models.consumable import AnycubicConsumableData as Data
from imprimante.measurement_freshness import Measurements
from imprimante.printer_engine import FIELDS
from imprimante.printer_values import safeget, serial

CATALOGUE = [
    {"title": "Quiet", "print_speed_mode": 0},
    {"title": "Standard", "print_speed_mode": 1},
    {"title": "Sport", "print_speed_mode": 2},
]


def _project(identifier=7, mode=1, pct=100, catalogue=CATALOGUE):
    """Tâche Cloud fictive : réglage de vitesse du fichier et catalogue des modes."""
    return CloudProject(
        api_parent=Mock(),
        id=identifier,
        taskid=identifier,
        gcode_id=2,
        estimate=0,
        progress=10,
        status=1,
        create_time=0,
        gcode_name="fixture.gcode",
        print_speed_mode=mode,
        print_speed_pct=pct,
        available_print_speed_modes=catalogue,
    )


def _printer(project=None):
    """Imprimante S1 fictive dont la tâche en cours est connue du Cloud."""
    printer = CloudPrinter(
        api_parent=Mock(),
        machine_type=20025,
        machine_name="Anycubic Kobra S1",
        id=1,
        device_status=1,
        ignore_init_errors=True,
    )
    printer._latest_project = _project() if project is None else project
    return printer


def _update(printer, settings, taskid="7", state="done"):
    """Rapport « print/update » de la machine, comme après un changement depuis le slicer."""
    report = Data(
        {
            "type": "print",
            "action": "update",
            "state": state,
            "code": 200,
            "data": {"taskid": taskid, "settings": settings},
        }
    )
    printer._process_mqtt_update_print("update", state, report)


def _speed(printer):
    """Champs de vitesse de l’état publié, lus par la même table que le moteur."""
    keys = (
        "print_speed_mode",
        "print_speed_pct",
        "job_speed_mode",
        "print_speed_source",
        "job_print_speed_mode",
        "job_print_speed_pct",
    )
    return {key: serial(safeget(printer, FIELDS[key])) for key in keys}


class VitesseMachine(unittest.TestCase):
    """L’observation courante, le réglage initial et le catalogue restent séparés."""

    def test_sans_rapport_le_reglage_du_fichier_sert_de_repli_explicite(self):
        """Tant que la machine n’a rien dit, le réglage du projet est affiché et marqué comme tel."""
        self.assertEqual(
            _speed(_printer()),
            {
                "print_speed_mode": 1,
                "print_speed_pct": 100,
                "job_speed_mode": "Standard",
                "print_speed_source": {"print_speed_mode": "project", "print_speed_pct": "project"},
                "job_print_speed_mode": 1,
                "job_print_speed_pct": 100,
            },
        )

    def test_changement_depuis_le_slicer_puis_reponse_cloud_plus_ancienne(self):
        """Le rapport de la machine n’est pas masqué par un relevé Cloud qui porte encore le fichier."""
        printer = _printer()
        _update(printer, {"print_speed_mode": 2, "print_speed_pct": 76})
        printer._latest_project.update_with_project(_project(mode=1, pct=100))
        self.assertEqual(
            _speed(printer),
            {
                "print_speed_mode": 2,
                "print_speed_pct": 76,
                "job_speed_mode": "Sport",
                "print_speed_source": {"print_speed_mode": "printer", "print_speed_pct": "printer"},
                "job_print_speed_mode": 1,
                "job_print_speed_pct": 100,
            },
        )

    def test_rapport_start_updated_lu_de_meme(self):
        """« print/start/updated » porte aussi les réglages en cours dans settings."""
        printer = _printer()
        report = Data(
            {
                "type": "print",
                "action": "start",
                "state": "updated",
                "code": 200,
                "data": {"taskid": "7", "settings": {"print_speed_mode": 2}},
            }
        )
        printer._process_mqtt_update_print("start", "updated", report)
        self.assertEqual(printer.current_print_speed_mode, 2)

    def test_mode_inconnu_du_catalogue_garde_son_numero(self):
        """Un mode absent du catalogue Cloud s’affiche par son numéro, pas par le nom du fichier."""
        printer = _printer()
        _update(printer, {"print_speed_mode": 5})
        self.assertEqual(_speed(printer)["job_speed_mode"], "5")
        self.assertEqual(_speed(printer)["print_speed_mode"], 5)

    def test_description_absente_garde_le_numero(self):
        """Un nom vide dans le catalogue ne donne pas un libellé vide."""
        printer = _printer(_project(catalogue=[{"title": "", "print_speed_mode": 2}]))
        _update(printer, {"print_speed_mode": 2})
        self.assertEqual(_speed(printer)["job_speed_mode"], "2")

    def test_catalogue_absent(self):
        """Sans catalogue, le mode rapporté reste visible en numéro."""
        printer = _printer(_project(catalogue=None))
        _update(printer, {"print_speed_mode": 2})
        self.assertEqual(_speed(printer)["job_speed_mode"], "2")

    def test_pourcentage_absent_du_rapport(self):
        """Un rapport sans pourcentage met le mode à jour et laisse le pourcentage au fichier."""
        printer = _printer()
        _update(printer, {"print_speed_mode": 2})
        speed = _speed(printer)
        self.assertEqual((speed["print_speed_mode"], speed["print_speed_pct"]), (2, 100))
        self.assertEqual(
            speed["print_speed_source"],
            {"print_speed_mode": "printer", "print_speed_pct": "project"},
        )

    def test_valeur_illisible_garde_la_derniere_observation(self):
        """-1, None ou un texte ne remplacent pas la dernière valeur rapportée."""
        printer = _printer()
        _update(printer, {"print_speed_mode": 2, "print_speed_pct": 76})
        for bad in (-1, None, "?"):
            _update(printer, {"print_speed_mode": bad, "print_speed_pct": bad})
        self.assertEqual(
            (printer.current_print_speed_mode, printer.current_print_speed_pct), (2, 76)
        )

    def test_zero_rapporte_est_une_valeur(self):
        """Le mode 0 rapporté par la machine n’est pas remplacé par le réglage du fichier."""
        printer = _printer()
        _update(printer, {"print_speed_mode": 0, "print_speed_pct": 0})
        speed = _speed(printer)
        self.assertEqual((speed["print_speed_mode"], speed["job_speed_mode"]), (0, "Quiet"))
        self.assertEqual(speed["print_speed_pct"], 0)

    def test_valeur_de_depart_de_la_bibliotheque_n_est_pas_une_observation(self):
        """La bibliothèque amont démarre à 0 : sans rapport, ce 0 ne doit pas passer pour la machine."""
        printer = _printer(_project(mode=None, pct=None))
        self.assertEqual(
            (printer.current_print_speed_mode, printer.current_print_speed_pct), (None, None)
        )
        self.assertEqual(
            printer.print_speed_source, {"print_speed_mode": None, "print_speed_pct": None}
        )
        self.assertIsNone(printer.current_print_speed_mode_string)

    def test_rapport_d_une_autre_tache_ignore(self):
        """Un rapport qui cite une autre tâche ne change pas la vitesse de la tâche affichée."""
        printer = _printer()
        _update(printer, {"print_speed_mode": 2}, taskid="8")
        self.assertEqual(printer.print_speed_source["print_speed_mode"], "project")

    def test_nouvelle_tache_repart_du_fichier(self):
        """La vitesse vue pendant une tâche ne décrit pas la suivante."""
        printer = _printer()
        _update(printer, {"print_speed_mode": 2, "print_speed_pct": 76})
        printer._latest_project = _project(identifier=8, mode=0, pct=100)
        self.assertEqual(
            (printer.current_print_speed_mode, printer.current_print_speed_pct), (0, 100)
        )
        _update(printer, {"print_speed_pct": 120}, taskid="8")
        self.assertEqual(
            (printer.current_print_speed_mode, printer.current_print_speed_pct), (0, 120)
        )

    def test_sans_tache(self):
        """Hors tâche, aucune vitesse n’est inventée."""
        printer = _printer()
        printer._latest_project = None
        self.assertIsNone(printer.current_print_speed_mode)
        self.assertIsNone(printer.current_print_speed_mode_string)


class ProvenanceVitesse(unittest.TestCase):
    """La fraîcheur affichée suit la valeur machine, pas une valeur Cloud différente."""

    def test_valeur_cloud_differente_ne_justifie_pas_l_affichage(self):
        """Affichage 2 (machine) : la mesure Cloud 1 ne le rend pas « récent » à sa place."""
        store = Measurements(clock=lambda: 100.0)
        epoch = object()
        store.mqtt(
            {"type": "print", "action": "update", "data": {"settings": {"print_speed_mode": 2}}},
            epoch,
        )
        store.cloud_project({"print_speed_mode": 1})
        view = store.view("print_speed_mode", epoch, displayed=2)
        self.assertEqual((view["state"], view["source"]), ("fresh", "mqtt"))

    def test_nouvelle_session_mqtt(self):
        """Après une reconnexion, la dernière valeur machine reste affichée mais n’est plus récente."""
        store = Measurements(clock=lambda: 100.0)
        store.mqtt(
            {"type": "print", "action": "update", "data": {"settings": {"print_speed_mode": 2}}},
            object(),
        )
        self.assertEqual(store.view("print_speed_mode", object(), displayed=2)["state"], "stale")

    def test_imprimante_hors_ligne(self):
        """Hors ligne, la dernière valeur machine est marquée ancienne au lieu de disparaître."""
        store = Measurements(clock=lambda: 100.0)
        epoch = object()
        store.mqtt(
            {"type": "print", "action": "update", "data": {"settings": {"print_speed_mode": 2}}},
            epoch,
        )
        view = store.view("print_speed_mode", epoch, online=False, displayed=2)
        self.assertEqual((view["state"], view["source"]), ("stale", "mqtt"))


if __name__ == "__main__":
    unittest.main()
