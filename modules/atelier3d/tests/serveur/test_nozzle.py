"""Vérifie le stockage local de la buse montée et sa reprise par la sauvegarde d’appdata."""

import json
from pathlib import Path
import tempfile
import unittest

from imprimante.nozzle import read_nozzle, update_nozzle


class NozzleTests(unittest.TestCase):
    """La buse indiquée reste dans un fichier local, sans jamais viser l’imprimante."""

    def test_saved_nozzle_is_read_back(self):
        """Enregistre « laiton, 0,4 mm, depuis la mise en service » puis relit le fichier."""
        with tempfile.TemporaryDirectory() as directory:
            path = Path(directory) / "nozzle.json"
            self.assertIsNone(read_nozzle(path))
            data = {"material": "brass", "diameter": 0.4, "installed": "origin"}
            self.assertEqual(update_nozzle(path, data), data)
            self.assertEqual(read_nozzle(path), data)
            self.assertEqual(path.stat().st_mode & 0o777, 0o600)

    def test_nozzle_can_be_changed_with_an_installation_date(self):
        """Une nouvelle buse remplace l’ancienne et garde sa date de pose."""
        with tempfile.TemporaryDirectory() as directory:
            path = Path(directory) / "nozzle.json"
            update_nozzle(path, {"material": "brass", "diameter": 0.4, "installed": "origin"})
            data = {"material": "hardened-steel", "diameter": 0.6, "installed": "2026-11-19"}
            self.assertEqual(update_nozzle(path, data), data)
            self.assertEqual(read_nozzle(path), data)

    def test_invalid_values_are_refused_and_keep_the_previous_nozzle(self):
        """Une saisie invalide lève une erreur sans toucher au fichier."""
        with tempfile.TemporaryDirectory() as directory:
            path = Path(directory) / "nozzle.json"
            saved = {"material": "brass", "diameter": 0.4, "installed": "origin"}
            update_nozzle(path, saved)
            for change in (
                {"material": "or"},
                {"material": None},
                {"diameter": 0},
                {"diameter": 5},
                {"diameter": True},
                {"diameter": "0.4"},
                {"diameter": float("nan")},
                {"installed": "hier"},
                {"installed": "2026-02-30"},
                {"installed": None},
            ):
                with self.subTest(change=change), self.assertRaises(ValueError):
                    update_nozzle(path, {**saved, **change})
            self.assertEqual(read_nozzle(path), saved)

    def test_unreadable_file_means_no_nozzle(self):
        """Un fichier abîmé ou inattendu ne bloque pas la fenêtre Entretien."""
        with tempfile.TemporaryDirectory() as directory:
            path = Path(directory) / "nozzle.json"
            for content in ("{", "[]", json.dumps({"material": "or"})):
                path.write_text(content, encoding="utf-8")
                self.assertIsNone(read_nozzle(path), content)
