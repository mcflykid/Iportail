import tempfile
import unittest
from errno import ENOSPC
from pathlib import Path
from types import SimpleNamespace
from unittest.mock import AsyncMock, Mock, patch

from aiohttp.test_utils import TestClient, TestServer

from atelier.identifiants_coffre import ConfirmationCompteIndeterminee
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

        def sauvegarder(_resultat, *, nouveau_compte):
            self.assertTrue(nouveau_compte)
            self.assertFalse((self.prive / "imprimante-suivie").exists())

        compte = suivi.compte
        compte.path = self.prive / "session-fictive"
        with patch("lecteur.PROFIL", "profil_disponible"), patch.object(
                compte, "_login_result", return_value={"access_token": "nouveau-jeton-fictif"}), patch.object(
                compte, "valid", return_value=True), patch.object(compte, "save", side_effect=sauvegarder), patch.object(
                compte, "_ecrire_identifiants"):
            self.assertTrue(await suivi.associer("b@example.invalid", "mot-de-passe-fictif"))
        await self.relever(101, [7, 8], None)
        self.client_fictif(suivi, 202, [7, 8])
        await suivi.lecture_cloud()
        self.assertIsNone(suivi.selection)

    async def test_echec_de_purge_bloque_la_reassociation_avant_enregistrement(self):
        suivi = await self.relever(101, [7, 8], None)
        ref = next(iter(suivi.imprimantes))
        self.assertTrue(await suivi.selectionner(ref))
        compte = suivi.compte
        compte.path = self.prive / "session-fictive"
        with patch("lecteur.PROFIL", "profil_disponible"), patch.object(
                compte, "_login_result", return_value={"access_token": "nouveau-jeton-fictif"}), patch.object(
                compte, "valid", return_value=True), patch.object(compte, "save") as sauvegarder, patch.object(
                compte, "_ecrire_identifiants") as ecrire, patch(
                "atelier.selection.suspendre", side_effect=PermissionError("Purge fictive refusée")):
            self.assertFalse(await suivi.associer("a@example.invalid", "nouveau-mot-de-passe-fictif"))
            sauvegarder.assert_not_called()
            ecrire.assert_not_called()
        self.assertEqual(suivi.selection, ref)
        await self.relever(101, [7, 8], 7)

    async def test_refus_confirme_retablit_la_preference_mais_pas_un_accord_perdu(self):
        for erreur, cible in ((OSError("Refus fictif"), 7), (ConfirmationCompteIndeterminee("Accord fictif perdu"), None)):
            with self.subTest(erreur=type(erreur).__name__):
                (self.prive / "imprimante-suivie").unlink(missing_ok=True)
                suivi = await self.relever(101, [7, 8], None)
                self.assertTrue(await suivi.selectionner(next(iter(suivi.imprimantes))))
                compte = suivi.compte
                compte.path = self.prive / "session-fictive"
                compte.path.write_bytes(b"ancienne-session-fictive")
                compte.coffre = SimpleNamespace(ecrire=Mock(side_effect=erreur))
                with patch("lecteur.PROFIL", "profil_disponible"), patch.object(
                        compte, "_login_result", return_value={"access_token": "nouveau-jeton-fictif"}), patch.object(
                        compte, "valid", return_value=True):
                    self.assertFalse(await suivi.associer("b@example.invalid", "mot-de-passe-fictif"))
                self.assertEqual(compte.path.exists(), cible is not None)
                await self.relever(101, [7, 8], cible)

    async def test_changement_de_jeton_relit_le_catalogue_apres_verification_du_compte(self):
        suivi = await self.relever(101, [7, 8], None)
        self.assertTrue(await suivi.selectionner(next(iter(suivi.imprimantes))))
        suivi.compte.renew_after_rejection = AsyncMock(return_value="autre-jeton-fictif")
        suivi.compte.token.side_effect = ["jeton-fictif", "autre-jeton-fictif"]

        async def catalogue_apres_renouvellement(_endpoint):
            await suivi.renouveler()
            return []  # Ce catalogue ne doit jamais purger la préférence.

        suivi.client.lire.side_effect = catalogue_apres_renouvellement
        relance = self.lecteur(101, [7, 8]).client
        with patch("lecteur.Client", return_value=relance):
            await suivi.lecture_cloud()
        relance.get_user_info.assert_awaited_once()
        self.assertEqual(suivi.cible[0], 7)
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
