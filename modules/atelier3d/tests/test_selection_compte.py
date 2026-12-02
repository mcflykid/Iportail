import tempfile
import unittest
from errno import ENOSPC
from pathlib import Path
from types import SimpleNamespace
from unittest.mock import AsyncMock, patch

from aiohttp.test_utils import TestClient, TestServer

from lecteur import API_ENDPOINT, Suivi, application


class SelectionCompte(unittest.IsolatedAsyncioTestCase):
    def setUp(self):
        temporaire = tempfile.TemporaryDirectory()
        self.addCleanup(temporaire.cleanup)
        self.prive = Path(temporaire.name) / "private"
        self.prive.mkdir(mode=0o700)

    def lecteur(self, compte, machines):
        suivi = Suivi(AsyncMock())
        suivi.dossier_selection = self.prive
        suivi.compte.token = AsyncMock(return_value="jeton-fictif")
        suivi.connecter_mqtt = AsyncMock()
        self.client_fictif(suivi, compte, machines)
        return suivi

    def client_fictif(self, suivi, compte, machines):
        client = AsyncMock()
        client.revision = 0
        client.anycubic_auth = SimpleNamespace(api_user_id=compte)

        async def lire(endpoint, *, query=None):
            if endpoint == API_ENDPOINT.printer_get_printers:
                return [{"id": machine, "model": "Anycubic Kobra S1", "key": "cle-fictive"} for machine in machines]
            return {"id": int(query["id"])}

        client.lire.side_effect = lire
        suivi.client = client
        suivi.jeton = "jeton-fictif"
        return client

    async def relever(self, compte, machines, cible):
        suivi = self.lecteur(compte, machines)
        await suivi.lecture_cloud()
        self.assertEqual(suivi.cible[0] if suivi.cible else None, cible)
        return suivi

    async def test_redemarrage_et_compte_distinct_avec_le_meme_id_machine(self):
        suivi = await self.relever(101, [7, 8], None)
        ref = next(iter(suivi.imprimantes))
        self.assertTrue(await suivi.selectionner(ref))
        relance = await self.relever(101, [7, 9], 7)
        self.assertNotEqual(relance.selection, ref)
        await self.relever(202, [7, 9], None)
        await self.relever(101, [7, 9], None)

    async def test_retrait_et_choix_automatique_non_memorise(self):
        await self.relever(101, [7], 7)
        suivi = await self.relever(101, [7, 8], None)
        self.assertTrue(await suivi.selectionner(next(iter(suivi.imprimantes))))
        await self.relever(101, [8], 8)
        await self.relever(101, [7, 8], None)

    async def test_echec_catalogue_ne_supprime_pas_la_preference(self):
        suivi = await self.relever(101, [7, 8], None)
        self.assertTrue(await suivi.selectionner(next(iter(suivi.imprimantes))))
        suivi.client.lire.side_effect = ValueError("Catalogue fictif indisponible")
        with self.assertRaises(ValueError):
            await suivi.lecture_cloud()
        await self.relever(101, [7, 8], 7)

    async def test_doublon_ne_purge_pas_le_choix_et_n_est_pas_selectionnable(self):
        suivi = await self.relever(101, [7, 8], None)
        ref = next(iter(suivi.imprimantes))
        self.assertTrue(await suivi.selectionner(ref))
        self.client_fictif(suivi, 101, [7, 7, 8])
        await suivi.lecture_cloud()
        self.assertEqual(suivi.cible[0], 8)
        self.assertFalse(await suivi.selectionner(ref))
        self.client_fictif(suivi, 101, [7, 8])
        await suivi.lecture_cloud()
        self.assertEqual(suivi.cible[0], 7)

    async def test_disque_plein_signale_un_echec_et_conserve_le_choix(self):
        suivi = await self.relever(101, [7, 8], None)
        ancienne, nouvelle = suivi.imprimantes
        self.assertTrue(await suivi.selectionner(ancienne))
        with patch("lecteur.Suivi", return_value=suivi), patch(
                "atelier.selection.remplacer_fichier_prive", side_effect=OSError(ENOSPC, "Disque plein fictif")):
            async with TestClient(TestServer(await application())) as http:
                reponse = await http.post("/imprimante", json={"id": nouvelle})
                self.assertEqual(reponse.status, 503)
                self.assertEqual(await reponse.json(), {"ok": False})
        self.assertEqual(suivi.selection, ancienne)
        await self.relever(101, [7, 8], 7)

    async def test_remplacement_du_compte_repart_sans_selection(self):
        suivi = await self.relever(101, [7, 8], None)
        self.assertTrue(await suivi.selectionner(next(iter(suivi.imprimantes))))
        suivi.compte.configure = AsyncMock()
        with patch("lecteur.PROFIL", "profil_disponible"):
            self.assertTrue(await suivi.associer("b@example.invalid", "mot-de-passe-fictif"))
        await self.relever(101, [7, 8], None)
        self.client_fictif(suivi, 202, [7, 8])
        await suivi.lecture_cloud()
        self.assertIsNone(suivi.selection)

    async def test_changement_de_jeton_pendant_la_lecture_invalide_le_catalogue(self):
        suivi = await self.relever(101, [7, 8], None)
        self.assertTrue(await suivi.selectionner(next(iter(suivi.imprimantes))))
        suivi.compte.renew_after_rejection = AsyncMock(return_value="autre-jeton-fictif")
        lire = suivi.client.lire.side_effect

        async def catalogue_apres_renouvellement(endpoint):
            await suivi.renouveler()
            return await lire(endpoint)

        suivi.client.lire.side_effect = catalogue_apres_renouvellement
        with self.assertRaises(ValueError):
            await suivi.lecture_cloud()
        await self.relever(101, [7, 8], 7)

    async def test_reconnexion_conserve_le_choix_si_le_compte_est_confirme(self):
        suivi = await self.relever(101, [7, 8], None)
        ref = next(iter(suivi.imprimantes))
        self.assertTrue(await suivi.selectionner(ref))
        suivi.compte.reconnect = AsyncMock()
        with patch("lecteur.PROFIL", "profil_disponible"):
            self.assertTrue(await suivi.reconnecter())
            self.client_fictif(suivi, 101, [7, 8])
            await suivi.lecture_cloud()
            self.assertEqual(suivi.selection, ref)
            self.assertTrue(await suivi.reconnecter())
        self.client_fictif(suivi, 202, [7, 8])
        await suivi.lecture_cloud()
        self.assertIsNone(suivi.selection)
