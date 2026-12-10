import asyncio
import tempfile
import unittest
from pathlib import Path
from unittest.mock import AsyncMock, MagicMock, patch

from aiohttp.test_utils import TestClient, TestServer

from anycubic_cloud_api.const.api_endpoints import API_ENDPOINT
from apercu_impression import HOTE_APERCU
from envoi_fichier_cloud import Gcode, deposer, nom_gcode
from fichiers_cloud import BibliothequeCloud
from lecteur import Suivi, application


class Validation(unittest.TestCase):
    def test_nom_local_sans_chemin(self):
        self.assertEqual(nom_gcode("Pièce.gcode"), "Pièce.gcode")
        for nom in ("../cube.gcode", "a\\cube.gcode", "cube.png", "", "a.gcode\x00"):
            self.assertIsNone(nom_gcode(nom))

    def test_contenu_par_blocs(self):
        gcode = Gcode()
        for bloc in (b"; Fichier fictif\nG", b"90\r\nG1 X", b"4 Y2"):
            gcode.ajouter(bloc)
        gcode.terminer()
        for fichier in (b"; seulement un commentaire", b"PK\x00\x01", b"G1 X2\n<a>", b"G1 " + b"X" * 17000):
            with self.assertRaises(ValueError):
                gcode = Gcode()
                gcode.ajouter(fichier)
                gcode.terminer()


class Depot(unittest.IsolatedAsyncioTestCase):
    async def test_un_cycle_sans_ordre_machine(self):
        url = f"https://{HOTE_APERCU}/fixture.gcode?signature=example"
        appel = AsyncMock(side_effect=[
            {"available_bytes": 100}, {"id": 5, "preSignUrl": url}, {"id": 7}, {},
        ])
        transferer = AsyncMock()
        resultat = await deposer("Pièce.gcode", 8, None, appel, transferer)
        self.assertEqual(resultat, {"etat": "indexe", "reservation_liberee": True, "id_interne": 7})
        self.assertEqual([a.args[0] for a in appel.await_args_list],
                         [API_ENDPOINT.user_store, API_ENDPOINT.lock_storage_space,
                          API_ENDPOINT.new_file_upload, API_ENDPOINT.unlock_storage_space])
        self.assertEqual(appel.await_args_list[1].args[1]["is_temp_file"], 0)
        transferer.assert_awaited_once_with(url, None, 8)

    async def test_hote_refuse_et_quotas_liberes(self):
        appel = AsyncMock(side_effect=[
            {"available_bytes": 100}, {"id": 5, "preSignUrl": "https://exemple.invalid/a"}, {},
        ])
        transferer = AsyncMock()
        resultat = await deposer("cube.gcode", 8, None, appel, transferer)
        self.assertEqual(resultat, {"etat": "refuse", "reservation_liberee": True})
        transferer.assert_not_awaited()
        self.assertEqual(appel.await_args.args, (API_ENDPOINT.unlock_storage_space, {"id": 5, "is_delete_cos": 0}))

    async def test_put_incertain_ne_declenche_ni_indexation_ni_rejeu(self):
        url = f"https://{HOTE_APERCU}/fixture.gcode"
        appel = AsyncMock(side_effect=[{"available_bytes": 100}, {"id": 5, "preSignUrl": url}, {}])
        transferer = AsyncMock(side_effect=TimeoutError())
        resultat = await deposer("cube.gcode", 8, None, appel, transferer)
        self.assertEqual(resultat, {"etat": "incertain", "reservation_liberee": True})
        self.assertEqual(appel.await_count, 3)
        transferer.assert_awaited_once()


class RouteDepot(unittest.IsolatedAsyncioTestCase):
    async def test_le_lecteur_refuse_le_depot_en_lecture_seule(self):
        suivi = Suivi(None)
        suivi.envoi_fichier_cloud = AsyncMock()
        with tempfile.TemporaryDirectory() as dossier, \
                patch.dict("os.environ", {"ATELIER3D_DONNEES": dossier, "ATELIER3D_COMMANDES": "0"}), \
                patch("lecteur.Suivi", return_value=suivi):
            async with TestClient(TestServer(await application())) as client:
                reponse = await client.post("/fichiers-cloud/envoi", data=b"G90\n", headers={
                    "Content-Type": "application/octet-stream", "X-Atelier-Fichier": "cube.gcode",
                })
                self.assertEqual(reponse.status, 403)
                suivi.envoi_fichier_cloud.assert_not_awaited()

    async def test_compte_modifie_pendant_reservation_bloque_transfert(self):
        suivi = Suivi(None)
        suivi.client = MagicMock(revision=0)
        suivi.client._cloud_request_budget.acquire = AsyncMock()
        suivi.entetes_pilotage = lambda: {}
        url = f"https://{HOTE_APERCU}/fixture.gcode"

        async def ecrire(_, endpoint, corps):
            if endpoint == API_ENDPOINT.lock_storage_space:
                suivi.client.revision += 1
                return {"code": 1, "data": {"id": 5, "preSignUrl": url}}
            self.assertEqual(endpoint, API_ENDPOINT.unlock_storage_space)
            self.assertEqual(corps, {"id": 5, "is_delete_cos": 0})
            return {"code": 1, "data": {}}

        with tempfile.TemporaryDirectory() as dossier, \
                patch.dict("os.environ", {"ATELIER3D_DONNEES": dossier, "ATELIER3D_COMMANDES": "1"}), \
                patch("lecteur.Suivi", return_value=suivi), \
                patch("suivi_fichiers.lire_stockage", return_value={"code": 1, "data": {"available_bytes": 100}}), \
                patch("suivi_fichiers.modifier_stockage", side_effect=ecrire) as modifier, \
                patch("envoi_fichier_cloud.aiohttp.ClientSession.put") as transfert:
            (Path(dossier) / "private").mkdir(mode=0o700)
            async with TestClient(TestServer(await application())) as client:
                reponse = await client.post("/fichiers-cloud/envoi", data=b"G90\n", headers={
                    "Content-Type": "application/octet-stream", "X-Atelier-Fichier": "cube.gcode",
                })
                self.assertEqual(reponse.status, 200)
                self.assertEqual(await reponse.json(), {"etat": "incertain", "reservation_liberee": True})
                transfert.assert_not_called()
                self.assertEqual(modifier.await_count, 2)

    async def test_corps_prive_jusqu_a_l_indexation_et_anti_doublon(self):
        suivi = Suivi(None)
        suivi.client = MagicMock(revision=0)
        suivi.entetes_pilotage = lambda: {}
        catalogue = BibliothequeCloud(b"fixture")
        suivi.bibliotheque_cloud = ((suivi.client, 0), catalogue)
        contenu = b"; Test fictif\nG90\nG1 X3"
        en_tetes = {"Content-Type": "application/octet-stream", "X-Atelier-Fichier": "Pi%C3%A8ce.gcode"}

        async def valider(nom, taille, fichier, _appeler, _transferer):
            self.assertEqual((nom, taille, fichier.read()), ("Pièce.gcode", len(contenu), contenu))
            self.assertEqual(list((Path(dossier) / "private").iterdir()), [])
            return {"etat": "indexe", "reservation_liberee": True, "id_interne": 42}

        with tempfile.TemporaryDirectory() as dossier, \
                patch.dict("os.environ", {"ATELIER3D_DONNEES": dossier, "ATELIER3D_COMMANDES": "1"}), \
                patch("lecteur.Suivi", return_value=suivi), patch("suivi_fichiers.deposer", side_effect=valider) as depot:
            (Path(dossier) / "private").mkdir(mode=0o700)
            async with TestClient(TestServer(await application())) as client:
                chemin = "/fichiers-cloud/envoi"
                refus = await client.post(chemin, data=b"PK", headers=en_tetes)
                self.assertEqual(refus.status, 400)
                depot.assert_not_awaited()
                for _ in range(2):
                    reponse = await client.post(chemin, data=contenu, headers=en_tetes)
                    self.assertEqual(reponse.status, 200)
                    self.assertEqual(await reponse.json(), {"etat": "indexe", "reservation_liberee": True,
                                                           "reference": catalogue.catalogue.reference("fichier", 42)})
                depot.assert_awaited_once()
                suivi.client.revision += 1
                reponse = await client.post(chemin, data=contenu, headers=en_tetes)
                self.assertEqual(await reponse.json(), {"etat": "indexe", "reservation_liberee": True})

    async def test_transfert_coupe_avant_la_fin_sans_depot_ni_ordre(self):
        # #202 : un envoi interrompu côté portail (onglet fermé, réseau coupé) n’est ni déposé ni indexé,
        # n’atteint jamais l’imprimante et libère le verrou d’envoi pour un nouvel essai.
        suivi = Suivi(None)
        suivi.client = MagicMock(revision=0)
        suivi.entetes_pilotage = lambda: {}
        suivi.executer_commande = AsyncMock()
        contenu = b"; Test fictif\nG90\nG1 X3"
        en_tetes = {"Content-Type": "application/octet-stream", "X-Atelier-Fichier": "cube.gcode"}
        with tempfile.TemporaryDirectory() as dossier, \
                patch.dict("os.environ", {"ATELIER3D_DONNEES": dossier, "ATELIER3D_COMMANDES": "1"}), \
                patch("lecteur.Suivi", return_value=suivi), \
                patch("suivi_fichiers.modifier_stockage") as modifier, \
                patch("suivi_fichiers.deposer", return_value={"etat": "indexe", "reservation_liberee": True}) as depot:
            (Path(dossier) / "private").mkdir(mode=0o700)
            async with TestClient(TestServer(await application())) as client:
                lecture, ecriture = await asyncio.open_connection(client.host, client.port)
                ecriture.write(b"POST /fichiers-cloud/envoi HTTP/1.1\r\nHost: localhost\r\n"
                               b"Content-Type: application/octet-stream\r\nX-Atelier-Fichier: cube.gcode\r\n"
                               b"Content-Length: 4096\r\n\r\n" + contenu)
                await ecriture.drain()
                for _ in range(100):
                    if suivi.envoi_cloud_en_cours:
                        break
                    await asyncio.sleep(0.01)
                self.assertTrue(suivi.envoi_cloud_en_cours)
                ecriture.close()
                await ecriture.wait_closed()
                for _ in range(200):
                    if not suivi.envoi_cloud_en_cours:
                        break
                    await asyncio.sleep(0.01)
                self.assertFalse(suivi.envoi_cloud_en_cours)
                depot.assert_not_awaited()
                modifier.assert_not_called()
                suivi.executer_commande.assert_not_called()
                self.assertEqual(list((Path(dossier) / "private").iterdir()), [])
                reponse = await client.post("/fichiers-cloud/envoi", data=contenu, headers=en_tetes)
                self.assertEqual(reponse.status, 200)
                depot.assert_awaited_once()
                suivi.executer_commande.assert_not_called()
