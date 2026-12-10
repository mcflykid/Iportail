import unittest
from contextlib import asynccontextmanager
from types import SimpleNamespace
from unittest.mock import AsyncMock, patch

from aiohttp.test_utils import TestClient, TestServer

from apercu_impression import HOTE_APERCU
from consultation_fichiers import origine_stockage, taille_telechargement, url_telechargement, LIMITE_OCTETS
from fichiers_cloud import BibliothequeCloud, CatalogueCloud
from lecteur import Suivi, application


class ConsultationFichiers(unittest.IsolatedAsyncioTestCase):
    def installer_bibliotheque(self, suivi, *, miniature=None):
        suivi.client = SimpleNamespace(revision=0)
        bibliotheque = BibliothequeCloud(b"f" * 32)
        suivi.bibliotheque_cloud = ((suivi.client, 0), bibliotheque)
        vue = bibliotheque.catalogue.fichiers([{
            "id": 7, "folder_id": 0, "is_folder": 0, "gcode_id": 6,
            "old_filename": "Pièce fictive.gcode", "thumbnail": miniature, "size": 8,
        }], 0)
        return vue["fichiers"][0]["reference"]

    async def test_apercu_exige_le_bon_fichier_et_le_bon_gcode(self):
        suivi = Suivi(None)
        ref = self.installer_bibliotheque(suivi)
        miniature = f"https://{HOTE_APERCU}/fixture.png"
        suivi.lire_cloud_bornee = AsyncMock(side_effect=[
            {"file_id": 99, "gcode_id": 6, "img": miniature},
            {"file_id": 7, "gcode_id": 6, "img": miniature},
        ])
        with patch("suivi_fichiers.telecharger_apercu", new_callable=AsyncMock, return_value=b"PNG fictif") as img:
            self.assertIsNone(await suivi.lire_apercu_fichier(ref))
            img.assert_not_awaited()
            self.assertEqual(await suivi.lire_apercu_fichier(ref), b"PNG fictif")
            img.assert_awaited_once_with(miniature)
            suivi.client.revision = 1
            self.assertIsNone(await suivi.lire_apercu_fichier(ref))
            img.assert_awaited_once()

    async def test_relais_binaire_nom_sans_lien_signe_et_ref_expiree(self):
        suivi = Suivi(None)
        ref = self.installer_bibliotheque(suivi)
        url = f"https://{HOTE_APERCU}/fixture.gcode?signature=example"
        suivi.lire_cloud_bornee = AsyncMock(return_value=[url])

        async def blocs():
            yield b"G28\n"
            yield b"G90\n"

        @asynccontextmanager
        async def ouvrir(destination, annonce):
            self.assertEqual((destination, annonce), (url, 8))
            yield blocs(), 8

        with patch("lecteur.Suivi", return_value=suivi), patch("suivi_fichiers.ouvrir_telechargement", ouvrir):
            async with TestClient(TestServer(await application())) as client:
                chemin = "/fichiers-cloud/telechargement"
                self.assertEqual((await client.get(chemin, params={"ref": "b" * 32})).status, 404)
                rep = await client.get(chemin, params={"ref": ref})
                self.assertEqual(rep.status, 200)
                self.assertEqual(await rep.read(), b"G28\nG90\n")
                self.assertIn("Pi%C3%A8ce%20fictive.gcode", rep.headers["Content-Disposition"])
                self.assertNotIn("signature", str(rep.headers))
                self.assertNotIn("Location", rep.headers)
                suivi.client.revision = 1
                self.assertEqual((await client.get(chemin, params={"ref": ref})).status, 404)
                self.assertEqual(suivi.lire_cloud_bornee.await_count, 1)

    def test_origine_exacte_et_sans_redirection(self):
        bonne = f"https://{HOTE_APERCU}/fixture.gcode?signature=example"
        self.assertTrue(origine_stockage(bonne))
        for url in (
            "https://127.0.0.1/fixture.gcode", f"http://{HOTE_APERCU}/fixture.gcode",
            f"https://{HOTE_APERCU}:443/fixture.gcode", f"https://{HOTE_APERCU}@exemple.invalid/a",
            f"https://{HOTE_APERCU}.exemple.invalid/a", f"https://{HOTE_APERCU}/a#fragment",
            "https://autre.s3.us-east-2.amazonaws.com/fixture.gcode",
            f"https://{HOTE_APERCU}/../fixture.gcode",
        ):
            self.assertFalse(origine_stockage(url), url)

    async def test_un_identifiant_et_une_seule_url(self):
        bonne = f"https://{HOTE_APERCU}/fixture.gcode?signature=example"
        appel = AsyncMock(return_value=[{"url": bonne}])
        self.assertEqual(await url_telechargement(appel, 7), bonne)
        self.assertEqual(appel.await_args.kwargs["corps"], {"ids": [7]})
        for reponse in ([bonne, bonne], [], [{"url": bonne, "id": 8}], ["https://exemple.invalid/a"]):
            appel.return_value = reponse
            self.assertIsNone(await url_telechargement(appel, 7))

    def test_taille_connue_et_borne(self):
        self.assertEqual(taille_telechargement(200, 8, None, 8), 8)
        for etat, longueur, compression, annonce in (
            (302, 8, None, 8), (206, 8, None, 8), (200, 8, "gzip", 8),
            (200, None, None, None), (200, 7, None, 8), (200, LIMITE_OCTETS + 1, None, None),
        ):
            self.assertIsNone(taille_telechargement(etat, longueur, compression, annonce))

    def test_miniature_et_taille_ne_quittent_pas_la_page_autorisee(self):
        catalogue = CatalogueCloud(b"x" * 32)
        miniature = f"https://{HOTE_APERCU}/fixture.png?signature=example"
        vue = catalogue.fichiers([{"id": 7, "folder_id": 0, "is_folder": 0, "gcode_id": 6,
                                  "old_filename": "fixture.gcode", "thumbnail": miniature, "size": 8}], 0)
        fichier, = vue["fichiers"]
        self.assertTrue(fichier["apercu"])
        self.assertTrue(fichier["telechargeable"])
        self.assertNotIn("signature", str(vue))
        self.assertEqual(catalogue.media_interne(fichier["reference"]), (miniature, 8))
        catalogue.fichiers([], 0)
        self.assertIsNone(catalogue.media_interne(fichier["reference"]))
