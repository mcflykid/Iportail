import asyncio
import io
import os
from pathlib import Path
import tempfile
from types import SimpleNamespace
import unittest
from unittest.mock import patch
from zipfile import ZipFile

from aiohttp.test_utils import TestClient, TestServer

from originaux import ArchiveOriginaux, ArchivePleine
from lecteur import Suivi, application


async def blocs(contenu):
    for debut in range(0, len(contenu), 16):
        yield contenu[debut:debut + 16]


class Originaux(unittest.IsolatedAsyncioTestCase):
    def setUp(self):
        temporaire = tempfile.TemporaryDirectory()
        self.addCleanup(temporaire.cleanup)
        self.prive = Path(temporaire.name) / "private"
        self.prive.mkdir(mode=0o700)
        self.archive = ArchiveOriginaux(self.prive)
        self.cle = "a" * 64
        self.autre = "b" * 64
        self.gcode = b"; Original fictif\nG28\nG1 X1\n"

    async def deposer(self, contenu=None, nom="Cube fictif.gcode", admis=lambda: True):
        contenu = self.gcode if contenu is None else contenu
        return await self.archive.deposer(self.cle, nom, len(contenu), blocs(contenu), admis)

    async def test_depot_durable_dedoublonne_et_isole(self):
        self.assertEqual(self.archive.lister(self.cle)["originaux"], [])
        original = await self.deposer()
        self.assertEqual(await self.deposer(), original)
        archive = ArchiveOriginaux(self.prive)
        self.assertEqual(archive.lister(self.cle)["originaux"], [original])
        self.assertEqual(archive.lister(self.autre)["originaux"], [])
        with self.assertRaises(FileNotFoundError):
            archive.ouvrir(self.autre, original["reference"])
        with self.assertRaises(FileNotFoundError):
            archive.retirer(self.autre, original["reference"])
        metadonnees, source = archive.ouvrir(self.cle, original["reference"])
        with source:
            self.assertEqual(source.read(), self.gcode)
        self.assertEqual(metadonnees["nom"], "Cube fictif.gcode")
        dossier = self.prive / "originaux"
        self.assertEqual(dossier.stat().st_mode & 0o777, 0o700)
        self.assertEqual(next(dossier.iterdir()).stat().st_mode & 0o777, 0o600)
        archive.retirer(self.cle, original["reference"])
        self.assertEqual(archive.lister(self.cle)["octets_utilises"], 0)

    async def test_validation_quota_et_changement_de_fiche(self):
        for nom, donnees in [("../cube.gcode", self.gcode), ("cube.html", self.gcode),
                              ("cube.gcode", b"<html>Fictif</html>"), ("cube.gcode.3mf", self.gcode)]:
            with self.subTest(nom=nom), self.assertRaises(ValueError):
                await self.deposer(donnees, nom)
        with self.assertRaises(ValueError):
            await self.archive.deposer(self.cle, "cube.gcode", 99, blocs(self.gcode), lambda: True)
        with self.assertRaises(FileNotFoundError):
            await self.deposer(admis=lambda: False)
        with patch("originaux.MAX_OCTETS_ARCHIVE", len(self.gcode) - 1), self.assertRaises(ArchivePleine):
            await self.deposer()
        self.assertEqual(list((self.prive / "originaux").iterdir()), [])

    async def test_deux_lecteurs_ne_partagent_pas_un_depot_en_cours(self):
        reception = asyncio.Event()

        async def interrompre():
            yield self.gcode
            reception.set()
            await asyncio.Future()

        tache = asyncio.create_task(self.archive.deposer(
            self.cle, "Cube.gcode", len(self.gcode), interrompre(), lambda: True))
        await reception.wait()
        try:
            autre_lecteur = ArchiveOriginaux(self.prive)
            self.assertEqual(autre_lecteur.lister(self.cle)["originaux"], [])
            with self.assertRaises(BlockingIOError):
                await autre_lecteur.deposer(self.autre, "Autre.gcode", len(self.gcode), blocs(self.gcode), lambda: True)
        finally:
            tache.cancel()
            with self.assertRaises(asyncio.CancelledError):
                await tache
        self.assertEqual(list((self.prive / "originaux").iterdir()), [])

    async def test_projet_contient_un_gcode_et_le_dossier_est_confiné(self):
        projet = io.BytesIO()
        with ZipFile(projet, "w") as archive:
            archive.writestr("[Content_Types].xml", "<Types/>")
            archive.writestr("Metadata/plate_1.gcode", self.gcode)
            archive.comment = b"f" * 65_535
        entree = await self.deposer(projet.getvalue(), "Pièce.gcode.3mf")
        self.assertEqual(entree["octets"], len(projet.getvalue()))
        (self.prive / "originaux").chmod(0o775)
        with self.assertRaises(PermissionError):
            self.archive.lister(self.cle)
        (self.prive / "originaux").rename(self.prive / "deplace")
        os.symlink(self.prive / "deplace", self.prive / "originaux")
        with self.assertRaises(OSError):
            self.archive.lister(self.cle)

    async def test_projet_piege_est_refuse_avant_lecture_de_son_repertoire(self):
        def projet(entrees, gcode=True):
            tampon = io.BytesIO()
            with ZipFile(tampon, "w") as archive:
                archive.writestr("[Content_Types].xml", "<Types/>")
                if gcode:
                    archive.writestr("Metadata/plate_1.gcode", self.gcode)
                for numero in range(entrees):
                    archive.writestr(f"Pieces/{numero}.txt", b"x")
            return tampon.getvalue()

        valide = projet(0)
        # Trop d’entrées, absence de G-code, répertoire final tronqué ou suivi d’octets en trop.
        pieges = {"trop_entrees": projet(2100), "sans_gcode": projet(0, gcode=False),
                  "tronque": valide[:-10], "octets_en_trop": valide + b"zz"}
        for nom, contenu in pieges.items():
            with self.subTest(nom=nom), self.assertRaises(ValueError):
                await self.deposer(contenu, "Piège.gcode.3mf")
        self.assertEqual(list((self.prive / "originaux").iterdir()), [])
        await self.deposer(valide, "Valide.gcode.3mf")

    def test_cle_issue_dune_fiche_terminee_et_stable_apres_reconnexion(self):
        suivi = Suivi(None)
        suivi.etat, suivi.selection, suivi.cible = "disponible", "a" * 32, (12, None)
        suivi.client = SimpleNamespace(revision=0, anycubic_auth=SimpleNamespace(api_user_id=314))
        ref = suivi.memoriser_fiche_historique(41, {"print_status": 2})
        cle, admis = suivi.autoriser_original(ref)
        self.assertRegex(cle, r"^[a-f0-9]{64}$")
        active = suivi.memoriser_fiche_historique(42, {"print_status": 1})
        self.assertIsNone(suivi.autoriser_original(active))
        suivi.fiches_impressions[ref]["expire"] = 0
        self.assertIsNone(suivi.autoriser_original(ref))
        self.assertTrue(admis())
        suivi.etat = "indisponible"
        self.assertTrue(admis())
        suivi.etat = "disponible"
        suivi.client.revision += 1
        self.assertFalse(admis())
        ref = suivi.memoriser_fiche_historique(41, {"print_status": 3})
        relue, admis = suivi.autoriser_original(ref)
        self.assertEqual(relue, cle)
        suivi.cible = (13, None)
        self.assertFalse(admis())
        suivi.cible = (12, None)
        suivi.client.anycubic_auth.api_user_id = 315
        self.assertFalse(admis())
        self.assertNotEqual(suivi.autoriser_original(ref)[0], cle)

    async def test_rotation_hors_ligne_libere_le_quota_et_conserve_la_copie_privee(self):
        with patch("originaux.MAX_OCTETS_ARCHIVE", len(self.gcode)):
            ancienne_entree = await self.deposer()
            self.assertFalse(self.archive.lister(self.autre)["place_disponible"])
            sauvegarde = self.prive.parent / "sauvegarde" / "private"
            sauvegarde.mkdir(parents=True, mode=0o700)
            (self.prive / "originaux").rename(sauvegarde / "originaux")
            neuf = ArchiveOriginaux(self.prive)
            self.assertTrue(neuf.lister(self.autre)["place_disponible"])
            with self.assertRaises(FileNotFoundError):
                neuf.ouvrir(self.autre, ancienne_entree["reference"])
            await neuf.deposer(self.autre, "Nouveau.gcode", len(self.gcode), blocs(self.gcode), lambda: True)
            _, source = ArchiveOriginaux(sauvegarde).ouvrir(self.cle, ancienne_entree["reference"])
            with source:
                self.assertEqual(source.read(), self.gcode)

    async def test_routes_du_lecteur_conservent_et_servent_seulement_la_fiche_admise(self):
        refer = "a" * 32
        route = "/historique/originaux"
        with patch.dict(os.environ, {"ATELIER3D_DONNEES": str(self.prive.parent), "ATELIER3D_COMMANDES": "1"}), \
                patch.object(Suivi, "autoriser_original", lambda _, ref: (self.cle, lambda: True) if ref == refer else None):
            async with TestClient(TestServer(await application())) as client:
                cible = {"ref": refer}
                entetes = {"Content-Type": "application/octet-stream", "X-Atelier-Fichier": "Cube.gcode"}
                async with client.post(route + "/depot", params=cible, headers=entetes, data=self.gcode) as reponse:
                    self.assertEqual(reponse.status, 200)
                async with client.get(route, params=cible) as reponse:
                    original = (await reponse.json())["originaux"][0]["reference"]
                octets = {**cible, "original": original}
                async with client.get(route + "/telechargement", params=octets) as reponse:
                    self.assertEqual(reponse.status, 200)
                    self.assertTrue(reponse.headers["Content-Disposition"].startswith('attachment; filename="original"'))
                    self.assertEqual(await reponse.read(), self.gcode)
                async with client.post(route + "/retirer", params={**octets, "ref": "b" * 32}, json={}) as reponse:
                    self.assertEqual(reponse.status, 404)
                async with client.post(route + "/retirer", params=octets, json={}) as reponse:
                    self.assertEqual(reponse.status, 200)
                async with client.get(route + "/telechargement", params=octets) as reponse:
                    self.assertEqual(reponse.status, 404)
