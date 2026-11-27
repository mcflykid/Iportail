"""Vérifie la persistance et la lecture prudente du compteur d’entretien."""

import datetime
import json
import tempfile
import unittest
from pathlib import Path

from imprimante.maintenance import maintenance_rows, update_maintenance
from imprimante.nozzle import read_nozzle, update_nozzle


class MaintenanceTests(unittest.TestCase):
    """Une intervention reste enregistrée si le compteur disparaît ou recule."""

    def test_custom_operation_and_counter_reset(self):
        """Enregistre une opération, un relevé et une note, puis relit le fichier."""
        with tempfile.TemporaryDirectory() as directory:
            path = Path(directory) / "imprimante.maintenance.json"
            data = {"action": "save", "name": "Nettoyer le plateau", "interval": 50}
            (item,) = update_maintenance(path, data, 200, 100)
            self.assertIsNone(item["elapsed"])
            done = {"action": "done", "id": item["id"], "note": "Plateau nettoyé"}
            (item,) = update_maintenance(path, done, 200, 200)
            self.assertEqual(item["elapsed"], 0)
            (item,) = maintenance_rows(path, 249)
            self.assertEqual(item["elapsed"], 49)
            self.assertEqual(item["history"][0]["note"], "Plateau nettoyé")
            self.assertIsNone(maintenance_rows(path, 1)[0]["elapsed"])
            self.assertIsNone(maintenance_rows(path, None)[0]["elapsed"])
            with self.assertRaises(ValueError):
                update_maintenance(path, done, None, 300)

    def test_declared_counter_keeps_current_elapsed(self):
        """Un compteur antérieur déclaré laisse visibles les heures écoulées depuis."""
        with tempfile.TemporaryDirectory() as directory:
            path = Path(directory) / "imprimante.maintenance.json"
            data = {"action": "save", "name": "Graisser les axes", "interval": 200}
            (item,) = update_maintenance(path, data, 305.6, 100)
            done = {"action": "done", "id": item["id"], "note": "", "last_hours": 255}
            (item,) = update_maintenance(path, done, 305.6, 200)
            self.assertAlmostEqual(item["elapsed"], 50.6)
            self.assertEqual(item["history"][0]["hours"], 255)
            with self.assertRaises(ValueError):
                update_maintenance(path, {**done, "last_hours": 400}, 305.6, 300)

    def test_calendar_and_filament_units(self):
        """Les jours suivent la date d’intervention ; les kg suivent le filament cumulé."""
        with tempfile.TemporaryDirectory() as directory:
            path = Path(directory) / "imprimante.maintenance.json"
            day = 86400
            rows = maintenance_rows(path, 10, defaults=True, material="1.5 kg", now=100 * day)
            self.assertEqual({row["unit"] for row in rows}, {"hours", "days", "kg"})
            self.assertTrue(all(row["elapsed"] is None for row in rows))
            cutter = {"action": "done", "id": "cutter", "note": ""}
            update_maintenance(path, cutter, 10, 100 * day, defaults=True, material="1500 g")
            screw = {"action": "done", "id": "z-screw", "note": ""}
            update_maintenance(path, screw, None, 100 * day, material="1,5 kg")
            rows = {
                r["id"]: r for r in maintenance_rows(path, 12, material="4.6 kg", now=130 * day)
            }
            self.assertAlmostEqual(rows["cutter"]["elapsed"], 3.1)
            self.assertEqual(rows["z-screw"]["elapsed"], 30)
            unknown = {r["id"]: r for r in maintenance_rows(path, 12, material="?")}
            self.assertIsNone(unknown["cutter"]["elapsed"])

    def test_legacy_axes_operation_no_longer_greases_x(self):
        """L’ancien défaut reste en place mais n’invite plus à graisser l’axe X."""
        with tempfile.TemporaryDirectory() as directory:
            path = Path(directory) / "imprimante.maintenance.json"
            path.write_text(
                '[{"id": "axes", "name": "Graisser les axes et tiges", "interval": 200,'
                ' "enabled": true, "history": []}]',
                encoding="utf-8",
            )
            (row,) = maintenance_rows(path, 10)
            self.assertIn("jamais l’axe X", row["name"])
            self.assertEqual(row["unit"], "hours")

    def test_new_logbook_has_the_nozzle_swap_line(self):
        """Un carnet neuf propose « Vérifier ou changer la buse » tous les 500 h, à côté du nettoyage à 50 h."""
        with tempfile.TemporaryDirectory() as directory:
            path = Path(directory) / "imprimante.maintenance.json"
            rows = {row["id"]: row for row in maintenance_rows(path, 10, defaults=True)}
            self.assertEqual(rows["nozzle-swap"]["interval"], 500)
            self.assertEqual(rows["nozzle-swap"]["unit"], "hours")
            self.assertEqual(rows["nozzle"]["interval"], 50)
            self.assertEqual(
                rows["nozzle"]["name"], "Nettoyer la buse et contrôler la chaussette silicone"
            )

    def test_nozzle_swap_line_goes_soon_then_late(self):
        """La ligne passe « bientôt » à 80 % de l’intervalle (400 h), puis « en retard » à 500 h."""
        with tempfile.TemporaryDirectory() as directory:
            path = Path(directory) / "imprimante.maintenance.json"
            done = {"action": "done", "id": "nozzle-swap", "note": "", "last_hours": 100}
            update_maintenance(path, done, 1000, 5, defaults=True)
            for hours, expected in ((499, 399), (500, 400), (600, 500)):
                rows = {r["id"]: r for r in maintenance_rows(path, hours)}
                self.assertEqual(rows["nozzle-swap"]["elapsed"], expected)
            self.assertGreaterEqual(expected, rows["nozzle-swap"]["interval"])

    def test_existing_logbook_gets_the_line_without_losing_anything(self):
        """Un carnet enregistré avant cette ligne la reçoit à la prochaine écriture ; rien n’est perdu."""
        with tempfile.TemporaryDirectory() as directory:
            path = Path(directory) / "imprimante.maintenance.json"
            history = [{"hours": 120, "time": 50, "note": "Fait à la main"}]
            path.write_text(
                json.dumps(
                    [
                        {
                            "id": "nozzle",
                            "name": "Nettoyer la buse et contrôler la chaussette silicone",
                            "interval": 80,
                            "unit": "hours",
                            "enabled": False,
                            "last_hours": 120,
                            "history": history,
                        },
                        {
                            "id": "perso",
                            "name": "Ma ligne",
                            "interval": 7,
                            "unit": "days",
                            "history": [],
                        },
                    ]
                ),
                encoding="utf-8",
            )
            rows = maintenance_rows(path, 130, defaults=True)
            # Sans ligne « Nettoyer la plaque » à côté de laquelle se placer, le plateau arrive en fin de carnet.
            self.assertEqual(
                [r["id"] for r in rows], ["nozzle", "nozzle-swap", "perso", "plate-check"]
            )
            self.assertEqual((rows[0]["interval"], rows[0]["enabled"]), (80, False))
            self.assertEqual(rows[0]["history"], history)
            self.assertEqual(rows[2]["name"], "Ma ligne")
            # Sans défauts (autre imprimante), le carnet reste tel que l’utilisateur l’a fait.
            self.assertEqual([r["id"] for r in maintenance_rows(path, 130)], ["nozzle", "perso"])
            # Une écriture quelconque fixe la migration dans le fichier.
            update_maintenance(path, {"action": "done", "id": "perso"}, 130, 99, defaults=True)
            stored = json.loads(path.read_text(encoding="utf-8"))
            self.assertEqual(
                [r["id"] for r in stored], ["nozzle", "nozzle-swap", "perso", "plate-check"]
            )
            self.assertEqual(stored[0]["history"], history)

    def test_deleted_nozzle_swap_line_does_not_come_back(self):
        """Supprimer la ligne est définitif : la migration ne la remet pas à chaque lecture."""
        with tempfile.TemporaryDirectory() as directory:
            path = Path(directory) / "imprimante.maintenance.json"
            rows = update_maintenance(
                path, {"action": "delete", "id": "nozzle-swap"}, 10, 1, defaults=True
            )
            self.assertNotIn("nozzle-swap", [r["id"] for r in rows])
            self.assertNotIn(
                "nozzle-swap", [r["id"] for r in maintenance_rows(path, 10, defaults=True)]
            )
            rows = update_maintenance(path, {"action": "done", "id": "bed"}, 10, 2, defaults=True)
            self.assertNotIn("nozzle-swap", [r["id"] for r in rows])
            with self.assertRaises(ValueError):
                update_maintenance(
                    path, {"action": "done", "id": "nozzle-swap"}, 10, 3, defaults=True
                )

    def test_done_on_nozzle_swap_updates_the_installation_date(self):
        """« Fait » remet le compteur à zéro et met la date de pose de la buse à aujourd’hui, le reste est gardé."""
        with tempfile.TemporaryDirectory() as directory:
            path = Path(directory) / "imprimante.maintenance.json"
            nozzle_path = Path(directory) / "nozzle.json"
            fiche = {"material": "hardened-steel", "diameter": 0.6, "installed": "2025-01-01"}
            update_nozzle(nozzle_path, fiche)
            now = 1795000000  # 2026-11-18 ou 19 selon le fuseau : on compare à la date locale du serveur
            done = {"action": "done", "id": "nozzle-swap", "note": "Buse changée"}
            rows = update_maintenance(
                path, done, 321.5, now, defaults=True, nozzle_path=nozzle_path
            )
            row = next(r for r in rows if r["id"] == "nozzle-swap")
            self.assertEqual(row["elapsed"], 0)
            self.assertEqual(
                read_nozzle(nozzle_path),
                {**fiche, "installed": datetime.date.fromtimestamp(now).isoformat()},
            )
            # Une autre ligne ne touche pas à la fiche buse.
            update_nozzle(nozzle_path, fiche)
            update_maintenance(
                path, {"action": "done", "id": "bed"}, 400, now, nozzle_path=nozzle_path
            )
            self.assertEqual(read_nozzle(nozzle_path), fiche)

    def test_done_on_nozzle_swap_without_nozzle_sheet_only_resets_the_counter(self):
        """Sans fiche buse, « Fait » ne crée rien : on n’invente ni matériau ni diamètre."""
        with tempfile.TemporaryDirectory() as directory:
            path = Path(directory) / "imprimante.maintenance.json"
            nozzle_path = Path(directory) / "nozzle.json"
            done = {"action": "done", "id": "nozzle-swap", "note": ""}
            update_maintenance(path, done, 50, 1, defaults=True, nozzle_path=nozzle_path)
            self.assertFalse(nozzle_path.exists())

    def test_new_logbook_has_the_plate_check_line(self):
        """Un carnet neuf propose « Vérifier l’état du plateau » tous les 100 h, après le nettoyage de la plaque."""
        with tempfile.TemporaryDirectory() as directory:
            path = Path(directory) / "imprimante.maintenance.json"
            rows = maintenance_rows(path, 10, defaults=True)
            by_id = {row["id"]: row for row in rows}
            self.assertEqual(by_id["plate-check"]["name"], "Vérifier l’état du plateau")
            self.assertEqual(
                (by_id["plate-check"]["interval"], by_id["plate-check"]["unit"]), (100, "hours")
            )
            self.assertEqual(by_id["bed"]["name"], "Nettoyer la plaque en acier")
            self.assertEqual(by_id["bed"]["interval"], 50)
            ids = [row["id"] for row in rows]
            self.assertEqual(ids.index("plate-check"), ids.index("bed") + 1)

    def test_plate_check_line_goes_soon_then_late(self):
        """La ligne passe « bientôt » à 80 % de l’intervalle (80 h), puis « en retard » à 100 h ; « Fait » remet à zéro."""
        with tempfile.TemporaryDirectory() as directory:
            path = Path(directory) / "imprimante.maintenance.json"
            done = {"action": "done", "id": "plate-check", "note": "", "last_hours": 100}
            update_maintenance(path, done, 1000, 5, defaults=True)
            for hours, expected in ((179, 79), (180, 80), (200, 100)):
                rows = {r["id"]: r for r in maintenance_rows(path, hours)}
                self.assertEqual(rows["plate-check"]["elapsed"], expected)
            self.assertGreaterEqual(expected, rows["plate-check"]["interval"])
            rows = update_maintenance(path, {"action": "done", "id": "plate-check"}, 200, 6)
            self.assertEqual(next(r for r in rows if r["id"] == "plate-check")["elapsed"], 0)

    def test_existing_logbook_gets_the_plate_line_without_losing_anything(self):
        """Un carnet déjà migré pour la buse reçoit la ligne plateau après « Nettoyer la plaque », rien n’est perdu."""
        with tempfile.TemporaryDirectory() as directory:
            path = Path(directory) / "imprimante.maintenance.json"
            history = [{"hours": 120, "time": 50, "note": "Nettoyée"}]
            path.write_text(
                json.dumps(
                    [
                        {
                            "id": "bed",
                            "name": "Nettoyer la plaque en acier",
                            "interval": 40,
                            "unit": "hours",
                            "enabled": True,
                            "last_hours": 120,
                            "history": history,
                        },
                        {"id": "nozzle-swap", "removed": True},
                        {
                            "id": "perso",
                            "name": "Ma ligne",
                            "interval": 7,
                            "unit": "days",
                            "history": [],
                        },
                    ]
                ),
                encoding="utf-8",
            )
            rows = maintenance_rows(path, 130, defaults=True)
            self.assertEqual([r["id"] for r in rows], ["bed", "plate-check", "perso"])
            self.assertEqual((rows[0]["interval"], rows[0]["history"]), (40, history))
            self.assertEqual([r["id"] for r in maintenance_rows(path, 130)], ["bed", "perso"])
            update_maintenance(path, {"action": "done", "id": "perso"}, 130, 99, defaults=True)
            stored = json.loads(path.read_text(encoding="utf-8"))
            self.assertEqual(
                [r["id"] for r in stored], ["bed", "plate-check", "nozzle-swap", "perso"]
            )

    def test_deleted_plate_check_line_does_not_come_back(self):
        """Supprimer la ligne est définitif : la migration ne la remet pas."""
        with tempfile.TemporaryDirectory() as directory:
            path = Path(directory) / "imprimante.maintenance.json"
            rows = update_maintenance(
                path, {"action": "delete", "id": "plate-check"}, 10, 1, defaults=True
            )
            self.assertNotIn("plate-check", [r["id"] for r in rows])
            self.assertNotIn(
                "plate-check", [r["id"] for r in maintenance_rows(path, 10, defaults=True)]
            )

    def test_filament_counter_parsing(self):
        """Les formats inattendus restent inconnus plutôt que d’inventer une échéance."""
        from imprimante.maintenance import filament_kg

        self.assertEqual(filament_kg("3.24 kg"), 3.24)
        self.assertEqual(filament_kg("850g"), 0.85)
        self.assertEqual(filament_kg(2), 2.0)
        for value in (None, "beaucoup", -1, float("nan"), True):
            self.assertIsNone(filament_kg(value))
