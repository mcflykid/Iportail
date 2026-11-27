"""La préparation locale d’une appdata neuve n’écrase aucune donnée."""

import os
from pathlib import Path
import tempfile
import unittest
import sys

sys.path.insert(0, str(Path(__file__).resolve().parents[2]))
from outils.preparer_appdata import preparer


class PreparationAppdata(unittest.TestCase):
    def test_cree_les_repertoires_et_le_mot_de_passe_prive(self):
        with tempfile.TemporaryDirectory() as temporaire:
            racine = Path(temporaire) / "atelier3d"

            resultat = preparer(racine, "MotDePasse-Fictif-739")

            self.assertEqual(resultat, "cree")
            self.assertTrue((racine / "state").is_dir())
            self.assertTrue((racine / "private").is_dir())
            self.assertEqual((racine / "private/web-password").read_text(), "MotDePasse-Fictif-739\n")
            self.assertEqual((racine / "private/web-password").stat().st_mode & 0o777, 0o600)
            self.assertEqual((racine / "private").stat().st_mode & 0o777, 0o700)

    def test_reprise_idempotente_preserve_le_mot_de_passe_deja_present(self):
        with tempfile.TemporaryDirectory() as temporaire:
            racine = Path(temporaire) / "atelier3d"
            preparer(racine, "MotDePasse-Fictif-739")
            secret = racine / "private/web-password"
            etat = racine / "state/nozzle.json"
            etat.write_text('{"installation":"conservee"}')
            os.chmod(secret, 0o600)
            resultat = preparer(racine, "Autre-MotDePasse-999")

            self.assertEqual(resultat, "existant")
            self.assertEqual(secret.read_text(), "MotDePasse-Fictif-739\n")
            self.assertEqual(etat.read_text(), '{"installation":"conservee"}')

    def test_refuse_un_mot_de_passe_trop_court_sans_creer_appdata(self):
        with tempfile.TemporaryDirectory() as temporaire:
            racine = Path(temporaire) / "atelier3d"

            with self.assertRaises(ValueError):
                preparer(racine, "court")

            self.assertFalse(racine.exists())


if __name__ == "__main__":
    unittest.main()
