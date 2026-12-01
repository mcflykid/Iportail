import tempfile
import unittest
from datetime import date, datetime, timezone
from pathlib import Path
from types import SimpleNamespace
from unittest.mock import AsyncMock

from archives_thermiques import ArchivesThermiques
from lecteur import Suivi
from tendances import lire_jours

AUJOURDHUI = date(2026, 12, 1)


def fiche(reference, depart="2026-12-01T00:00:00+00:00", minutes=10, etat="terminee"):
    return {"reference": reference, "depart": depart, "minutes": minutes, "etat": etat}


class Tendances(unittest.IsolatedAsyncioTestCase):
    async def test_historique_partiel_distingue_zero_et_absence_de_donnees(self):
        lire = AsyncMock(side_effect=[
            {"etat": "disponible", "suite": True, "impressions": [
                fiche("a", minutes=0), fiche("b", minutes=None, etat="arretee"),
                fiche("c", etat="en_cours"), fiche("d", depart="2026-11-25T00:00:00+00:00", minutes=None),
            ]},
            {"etat": "echange_limite"},
        ])
        jours, couverture = await lire_jours(lire, AUJOURDHUI, 7)
        self.assertFalse(couverture)
        self.assertEqual(lire.await_count, 2)
        self.assertEqual(jours[0], {"jour": "2026-12-01", "impressions": 2, "minutes": 0, "durees_connues": 1})
        self.assertIsNone(jours[-2]["impressions"])

    async def test_historique_complet_et_fiches_ambigues(self):
        ligne = fiche("a")
        lire = AsyncMock(return_value={"etat": "disponible", "suite": False, "impressions": [ligne]})
        jours, couverture = await lire_jours(lire, AUJOURDHUI, 7)
        self.assertTrue(couverture)
        self.assertEqual(jours[-1]["impressions"], 0)
        self.assertIsNone(jours[-1]["minutes"])
        for seconde_fiche in (ligne, fiche("b", depart=None), fiche(None), fiche("b", etat=None)):
            lire.return_value["impressions"] = [ligne, seconde_fiche]
            jours, couverture = await lire_jours(lire, AUJOURDHUI, 7)
            self.assertFalse(couverture)
            self.assertEqual(jours[0]["impressions"], 1)

    async def test_couverture_de_la_periode_sans_lire_la_fin_du_compte(self):
        recente = fiche("a")
        limite = fiche("b", depart="2026-11-25T00:00:00+00:00")
        ancienne = fiche("c", depart="2026-11-24T23:59:00+00:00")
        lire = AsyncMock(side_effect=[
            {"etat": "disponible", "suite": True, "impressions": [recente, limite, ancienne]},
            *[{"etat": "disponible", "suite": True, "impressions": []} for _ in range(10)],
        ])
        jours, couverture = await lire_jours(lire, AUJOURDHUI, 7)
        self.assertTrue(couverture)
        lire.assert_awaited_once_with(1)
        self.assertEqual(jours[1]["impressions"], 0)
        self.assertEqual(jours[-1]["impressions"], 1)

    async def test_ordre_incoherent_ou_date_manquante_ne_prouve_pas_la_couverture(self):
        ancienne = fiche("a", depart="2026-11-24T23:59:00+00:00")
        plus_recente = fiche("b", depart="2026-11-30T00:00:00+00:00")
        for lignes in ([ancienne, plus_recente], [fiche("c", depart=None, etat="en_cours"), ancienne]):
            lire = AsyncMock(side_effect=[
                {"etat": "disponible", "suite": True, "impressions": lignes},
                {"etat": "echange_limite"},
            ])
            jours, couverture = await lire_jours(lire, AUJOURDHUI, 7)
            self.assertFalse(couverture)
            self.assertEqual(lire.await_count, 2)
            self.assertIsNone(jours[0]["impressions"])

    async def test_parcours_borne(self):
        lire = AsyncMock(return_value={"etat": "disponible", "suite": True, "impressions": []})
        _, couverture = await lire_jours(lire, AUJOURDHUI, 30)
        self.assertFalse(couverture)
        self.assertEqual(lire.await_count, 10)

    async def test_le_lecteur_collecte_et_isole_les_temperatures_par_compte(self):
        with tempfile.TemporaryDirectory() as dossier:
            suivi = Suivi(None, ArchivesThermiques(dossier))
            suivi.etat, suivi.selection, suivi.cible = "disponible", "a" * 32, (12, None)
            suivi.lire_historique = AsyncMock(return_value={
                "etat": "disponible", "suite": False, "impressions": [],
            })
            suivi.client = SimpleNamespace(revision=0, anycubic_auth=SimpleNamespace(api_user_id=1))
            instant = datetime.now(timezone.utc).isoformat()
            suivi.releves.thermique.ajouter(instant, {"buse_c": 25, "consigne_buse_c": 115})
            resultat = await suivi.lire_tendances(suivi.selection, 7)
            self.assertTrue(resultat["archive_disponible"])
            self.assertEqual(resultat["jours"][0]["temperatures"], [[25, 25], None])
            suivi.changer_releves()
            suivi.client = SimpleNamespace(revision=0, anycubic_auth=SimpleNamespace(api_user_id=2))
            resultat = await suivi.lire_tendances(suivi.selection, 7)
            self.assertIsNone(resultat["jours"][0]["temperatures"])

    async def test_le_lecteur_ecarte_les_pages_apres_changement_de_session(self):
        suivi = Suivi(None)
        suivi.etat, suivi.selection, suivi.cible = "disponible", "a" * 32, (12, None)
        suivi.client = SimpleNamespace(revision=0)

        async def lire(*_):
            suivi.client.revision += 1
            return {"etat": "disponible", "suite": True, "impressions": []}

        suivi.lire_historique = AsyncMock(side_effect=lire)
        self.assertEqual(await suivi.lire_tendances(suivi.selection, 7), {"etat": "selection_indisponible"})
        suivi.lire_historique.assert_awaited_once()


class ArchiveThermique(unittest.TestCase):
    def test_persiste_les_extremes_et_efface_les_jours_expires(self):
        with tempfile.TemporaryDirectory() as dossier:
            archive = ArchivesThermiques(dossier)
            identite = "a" * 64
            archive.ajouter(identite, AUJOURDHUI, [
                [1796083200, 20, None, 100, 50],
                [1796083260, 21, 40, None, None],
                [1796083320, 19, 0, None, None],
            ])
            archive = ArchivesThermiques(dossier)
            self.assertEqual(archive.lire(identite, AUJOURDHUI), {"2026-12-01": [[19, 21], [0, 40]]})
            self.assertEqual(archive.lire("b" * 64, AUJOURDHUI), {})
            janvier = date(2026, 12, 31)
            archive.ajouter(identite, janvier, [])
            self.assertEqual(archive.lire(identite, janvier), {})
            self.assertEqual(archive.lire(identite, AUJOURDHUI), {})

    def test_ne_traverse_pas_un_lien(self):
        with tempfile.TemporaryDirectory() as dossier:
            cible = Path(dossier) / "ailleurs.json"
            cible.write_text("{}")
            (Path(dossier) / "temperatures-journalieres.json").symlink_to(cible)
            archive = ArchivesThermiques(dossier)
            with self.assertRaises(OSError):
                archive.lire("a" * 64, AUJOURDHUI)
            self.assertEqual(cible.read_text(), "{}")
