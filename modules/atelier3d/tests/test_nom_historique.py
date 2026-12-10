import sys
import unittest
from pathlib import Path

sys.path.insert(0, str(Path(__file__).parents[1] / "serveur"))
from impressions import detail_historique, resume_historique  # noqa: E402


class NomHistorique(unittest.TestCase):
    def test_un_tiret_laisse_la_place_au_nom_du_fichier(self):
        self.assertEqual(resume_historique({"task_name": "-", "gcode_name": "cube.gcode"})["nom"], "cube.gcode")
        self.assertEqual(resume_historique({"task_name": " - ", "gcode_name": ""})["nom"], "Impression sans nom")

    def test_le_detail_complete_le_nom_sans_changer_le_nom_deja_connu(self):
        ligne = {"task_name": "-", "model": "-", "start_time": 1800000000}
        self.assertEqual(detail_historique(ligne, {"gcode_name": "cube.gcode"})["nom"], "cube.gcode")
        self.assertEqual(detail_historique({**ligne, "gcode_name": "pion.gcode"}, {"gcode_name": "cube.gcode"})["nom"],
                         "pion.gcode")
        fiche = detail_historique(ligne, {"gcode_name": "-"})
        self.assertEqual(fiche["nom"], "Impression sans nom")
        self.assertEqual(fiche["depart"], "2027-01-15T08:00:00+00:00")


if __name__ == "__main__":
    unittest.main()
