"""Vérifie le stockage local de la plaque montée et sa reprise par la sauvegarde d’appdata."""

import json
from pathlib import Path
import tempfile
import unittest

from imprimante.plate import read_plate, update_plate


class PlateTests(unittest.TestCase):
    """La plaque indiquée reste dans un fichier local, sans jamais viser l’imprimante."""

    def test_saved_plate_is_read_back(self):
        """Enregistre « PEI texturée, d’origine » puis relit le fichier."""
        with tempfile.TemporaryDirectory() as directory:
            path = Path(directory) / "plate.json"
            self.assertIsNone(read_plate(path))
            data = {"type": "textured-pei", "installed": "origin"}
            self.assertEqual(update_plate(path, data), data)
            self.assertEqual(read_plate(path), data)
            self.assertEqual(path.stat().st_mode & 0o777, 0o600)

    def test_plate_can_be_changed_with_an_installation_date(self):
        """Une nouvelle plaque remplace l’ancienne et met la date de pose à jour."""
        with tempfile.TemporaryDirectory() as directory:
            path = Path(directory) / "plate.json"
            update_plate(path, {"type": "textured-pei", "installed": "origin"})
            data = {"type": "smooth-pei", "installed": "2026-11-19"}
            self.assertEqual(update_plate(path, data), data)
            self.assertEqual(read_plate(path), data)

    def test_invalid_values_are_refused_and_keep_the_previous_plate(self):
        """Une saisie invalide lève une erreur sans toucher au fichier."""
        with tempfile.TemporaryDirectory() as directory:
            path = Path(directory) / "plate.json"
            saved = {"type": "textured-pei", "installed": "origin"}
            update_plate(path, saved)
            for change in (
                {"type": "verre"},
                {"type": None},
                {"installed": "hier"},
                {"installed": "2026-02-30"},
                {"installed": None},
            ):
                with self.subTest(change=change), self.assertRaises(ValueError):
                    update_plate(path, {**saved, **change})
            with self.assertRaises(ValueError):
                update_plate(path, ["textured-pei"])
            self.assertEqual(read_plate(path), saved)

    def test_unreadable_file_means_no_plate(self):
        """Un fichier abîmé ou inattendu ne bloque pas la fenêtre Entretien."""
        with tempfile.TemporaryDirectory() as directory:
            path = Path(directory) / "plate.json"
            for content in ("{", "[]", json.dumps({"type": "verre"})):
                path.write_text(content, encoding="utf-8")
                self.assertIsNone(read_plate(path), content)
