import tempfile
import unittest
from pathlib import Path

from notes_historique import NotesHistorique


class NotesHistoriqueTest(unittest.IsolatedAsyncioTestCase):
    def test_note_persiste_et_rejette_les_valeurs_hors_bornes(self):
        with tempfile.TemporaryDirectory() as dossier:
            cle = "a" * 64
            notes = NotesHistorique(dossier)
            self.assertEqual(notes.noter(cle, 5)["note"], 5)
            self.assertEqual(NotesHistorique(dossier).lire(cle)["note"], 5)
            for valeur in (0, 6, True, "5"):
                with self.assertRaises(ValueError):
                    notes.noter(cle, valeur)

    def test_note_ne_peut_pas_utiliser_une_cle_non_hachee(self):
        with tempfile.TemporaryDirectory() as dossier:
            notes = NotesHistorique(dossier)
            with self.assertRaises(ValueError):
                notes.noter("tache-fictive", 3)
            self.assertIsNone(notes.lire("tache-fictive"))
            self.assertEqual([chemin.name for chemin in Path(dossier).iterdir()], [])

    async def test_note_reliee_a_lidentifiant_entier_de_tache_et_relue_apres_reouverture(self):
        from types import SimpleNamespace
        from unittest.mock import AsyncMock

        from lecteur import Suivi

        with tempfile.TemporaryDirectory() as dossier:
            suivi = Suivi(None, dossier_selection=dossier)
            suivi.etat, suivi.selection, suivi.cible = "disponible", "a" * 32, (12, None)
            suivi.client = SimpleNamespace(revision=0, anycubic_auth=SimpleNamespace(api_user_id=42),
                                           lire=AsyncMock(return_value=[{
                                               "printer_id": 12, "taskid": 41, "id": 7,
                                               "task_name": "cube-fictif.gcode", "print_status": 2,
                                           }]))
            suivi.entetes_pilotage = lambda: {}
            page = await suivi.lire_historique(suivi.selection, 1)
            reference = page["impressions"][0]["reference"]
            self.assertEqual(await suivi.noter_historique(reference, 4), {"etat": "disponible", "note": 4})
            fiche = suivi.fiche_historique_admise(reference)
            cle = suivi.cle_note_historique(fiche)
            self.assertEqual(NotesHistorique(dossier).lire(cle)["note"], 4)

    async def test_la_plage_de_dates_inclut_les_deux_jours_et_signale_la_troncature(self):
        from unittest.mock import AsyncMock, patch
        from lecteur import Suivi
        suivi = Suivi(None)
        suivi.selection = "b" * 32
        cible = (object(), 0, suivi.selection, 8)
        lignes = [{"depart": depart} for depart in (
            "2026-02-01T23:59:59Z", "2026-02-02T00:00:00Z", "2026-02-03T23:59:59Z", "2026-02-04T00:00:00Z")]
        page = AsyncMock(return_value={"etat":"disponible", "impressions": lignes, "suite": True})
        with (patch.object(suivi, "contexte_historique", return_value=cible),
              patch.object(suivi, "lire_historique", page), patch("suivi_historique.PAGES_HISTORIQUE_DATE_MAX", 1)):
            vue = await suivi.lire_historique_dates(suivi.selection, 1, "2026-02-02", "2026-02-03")
            self.assertEqual(vue["impressions"], lignes[1:3])
            self.assertTrue(vue["couverture_partielle"])
            self.assertFalse(vue["suite"])
            page.assert_awaited_once()
