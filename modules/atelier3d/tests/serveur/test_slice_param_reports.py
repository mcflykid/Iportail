"""Réponse getSliceParam fictive : les paramètres de tranche imbriqués sont gardés pour le projet."""

import types, unittest
from anycubic_cloud_api.data_models.consumable import AnycubicConsumableData
from anycubic.printer import CloudPrinter
from anycubic.project import CloudProject


class SliceParamReports(unittest.TestCase):
    """Le rapport passe par le vrai parseur ; aucun transport ni appareil."""

    def setUp(self):
        """Prépare une tâche fictive 10 et une imprimante réduite aux méthodes du parseur."""
        self.project = types.SimpleNamespace(_slice_param={})
        self.project.set_slice_param = types.MethodType(CloudProject.set_slice_param, self.project)
        self.printer = types.SimpleNamespace(_latest_project=self.project)
        self.printer._check_latest_project_id_valid = lambda project_id: project_id == 10
        for name in ("_process_mqtt_update_print", "_update_latest_project_slice_param"):
            setattr(self.printer, name, types.MethodType(getattr(CloudPrinter, name), self.printer))

    def test_nested_slice_param_is_kept_as_plain_data(self):
        """Les blocs MQTT enveloppés sont gardés comme des données simples, sans erreur de lecture."""
        payload = AnycubicConsumableData(
            {
                "data": {
                    "taskid": 10,
                    "slice_param": {
                        "layer_height": 0.2,
                        "filament": [{"type": "PLA", "weight": 12.5}],
                        "machine": {"name": "fixture"},
                    },
                }
            }
        )
        self.printer._process_mqtt_update_print("getSliceParam", "done", payload)
        kept = self.project._slice_param
        self.assertEqual(
            kept,
            {
                "layer_height": 0.2,
                "filament": [{"type": "PLA", "weight": 12.5}],
                "machine": {"name": "fixture"},
            },
        )
        self.assertIs(type(kept["machine"]), dict)
        self.assertIs(type(kept["filament"][0]), dict)
