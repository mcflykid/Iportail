import sys
import unittest
from pathlib import Path

sys.path.insert(0, str(Path(__file__).parents[1] / "serveur"))
from impressions import resume_historique  # noqa: E402


class NomHistorique(unittest.TestCase):
    def test_un_tiret_laisse_la_place_au_nom_du_fichier(self):
        self.assertEqual(resume_historique({"task_name": "-", "gcode_name": "cube.gcode"})["nom"], "cube.gcode")
        self.assertEqual(resume_historique({"task_name": " - ", "gcode_name": ""})["nom"], "Impression sans nom")


if __name__ == "__main__":
    unittest.main()
