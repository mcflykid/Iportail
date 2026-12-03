import base64
import hashlib
import json
import socket
import tempfile
import unittest
from pathlib import Path
from unittest.mock import patch

from aiohttp.test_utils import TestClient, TestServer

from atelier.coffre_filaments import CanalFilaments
from fiches_filament import FichesFilament, rapprochement
from lecteur import application
from releves import Releves, mesures_slot

IMAGE = ("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAIAAACQd1PeAAAADElEQVR4nGP4z8"
         "AAAAMBAQDJ/pLvAAAAAElFTkSuQmCC")


class CoffreFictif:
    def __init__(self):
        self.valeur = None
        self.refuser = False

    def lire(self):
        return self.valeur, hashlib.sha256(self.valeur).hexdigest() if self.valeur else None

    def ecrire(self, valeur, empreinte):
        if self.refuser or self.lire()[1] != empreinte:
            raise OSError("Relecture fictive impossible")
        self.valeur = valeur


class Filaments(unittest.TestCase):
    def fiche(self, **champs):
        return {"nom": "Bobine fictive", "matiere": "PLA", "sku": "FICTIF-1",
                "temperature": 42, "heures": 3, **champs}

    def test_photo_rechargee_et_retiree(self):
        image = IMAGE
        with tempfile.TemporaryDirectory() as dossier:
            depot = FichesFilament(dossier)
            identifiant = depot.modifier({"action": "enregistrer", **self.fiche(photo=image)})
            self.assertEqual(FichesFilament(dossier).lire()[0]["photo"], image)
            depot.modifier({"action": "enregistrer", "id": identifiant, **self.fiche(photo=None)})
            self.assertIsNone(FichesFilament(dossier).lire()[0]["photo"])

    def test_reprise_portable_et_photo_conservee_dans_le_volume(self):
        image = IMAGE
        coffre = CoffreFictif()
        with tempfile.TemporaryDirectory() as dossier, tempfile.TemporaryDirectory() as cible:
            identifiant = FichesFilament(dossier).modifier({"action": "enregistrer", **self.fiche(photo=image)})
            ancien = Path(dossier) / "fiches-filament.json"
            original = ancien.read_bytes()
            coffre.refuser = True
            with self.assertRaises(OSError):
                FichesFilament(dossier, coffre=coffre).lire()
            self.assertEqual(ancien.read_bytes(), original)
            coffre.refuser = False
            depot = FichesFilament(dossier, coffre=coffre)
            self.assertEqual(depot.lire()[0]["photo"], image)
            self.assertFalse(ancien.exists())
            enregistree, = json.loads(coffre.valeur)["fiches"]
            self.assertNotIn("photo", enregistree)
            self.assertEqual(enregistree["id"], identifiant)
            photo, = list(Path(dossier).glob("filament-*.png"))
            self.assertEqual(photo.stat().st_mode & 0o777, 0o600)
            cible_fiches = FichesFilament(cible, coffre=coffre)
            self.assertEqual(cible_fiches.lire()[0]["nom"], "Bobine fictive")
            self.assertIsNone(cible_fiches.lire()[0]["photo"])
            cible_fiches.modifier({"action": "enregistrer", "id": identifiant, **self.fiche(temperature=41)})
            self.assertEqual(depot.lire()[0]["photo"], image)
            depot.modifier({"action": "enregistrer", "id": identifiant, **self.fiche(photo=None)})
            self.assertFalse(photo.exists())

    def test_une_photo_endommagee_laisse_la_fiche_modifiable(self):
        coffre = CoffreFictif()
        with tempfile.TemporaryDirectory() as dossier:
            depot = FichesFilament(dossier, coffre=coffre)
            identifiant = depot.modifier({"action": "enregistrer", **self.fiche(photo=IMAGE)})
            photo, = list(Path(dossier).glob("filament-*.png"))
            photo.write_bytes(b"fichier endommage fictif" * 8000)
            self.assertIsNone(depot.lire()[0]["photo"])
            photo.write_bytes(base64.b64decode(IMAGE))
            self.assertEqual(depot.lire()[0]["photo"], IMAGE)
            photo.write_bytes(b"fichier endommage fictif" * 8000)
            self.assertIsNone(depot.lire()[0]["photo"])
            depot.modifier({"action": "enregistrer", "id": identifiant, **self.fiche(photo=IMAGE)})
            self.assertEqual(depot.lire()[0]["photo"], IMAGE)

    def test_un_refus_enleve_uniquement_les_nouvelles_photos_sans_reference(self):
        coffre = CoffreFictif()
        with tempfile.TemporaryDirectory() as dossier:
            depot = FichesFilament(dossier, coffre=coffre)
            coffre.refuser = True
            with self.assertRaises(OSError):
                depot.modifier({"action": "enregistrer", **self.fiche(photo=IMAGE)})
            self.assertFalse(list(Path(dossier).glob("filament-*.png")))
            coffre.refuser = False

            def reponse_perdue(contenu, empreinte):
                CoffreFictif.ecrire(coffre, contenu, empreinte)
                raise OSError("Réponse fictive perdue")

            with patch.object(coffre, "ecrire", reponse_perdue), self.assertRaises(OSError):
                depot.modifier({"action": "enregistrer", **self.fiche(photo=IMAGE)})
            self.assertEqual(depot.lire()[0]["photo"], IMAGE)
            self.assertEqual(len(list(Path(dossier).glob("filament-*.png"))), 1)

    def test_un_delai_depasse_ferme_le_canal(self):
        sortie, entree = socket.socketpair()
        canal = CanalFilaments(sortie)
        try:
            sortie.settimeout(0.02)
            with self.assertRaises(OSError):
                canal.lire()
            self.assertEqual(sortie.fileno(), -1)
            entree.settimeout(0.2)
            self.assertIn(b'"lire"', entree.recv(1024))
            self.assertEqual(entree.recv(1024), b"")
        finally:
            canal.fermer()
            entree.close()

    def test_sku_prive_et_retrait(self):
        connu = mesures_slot({"edit_status": 0, "status": 5, "sku": "AHPLBK-105"}, "ACE Pro")
        resultat = rapprochement(connu["rfid"], connu["sku"], ())
        self.assertEqual(resultat["nom"], "PLA Basic")
        self.assertEqual(resultat["sku"], "AHPLBK-105")
        self.assertEqual(rapprochement(False, connu["sku"], ()), {"etat": "manuel"})
        self.assertEqual(rapprochement(True, "INCONNU", ()), {"etat": "inconnu"})
        self.assertEqual(mesures_slot({"edit_status": 2, "sku": "AHPLBK-105"}, "ACE Pro"), {"occupation": "vide"})
        ancien = mesures_slot({"edit_status": 0, "status": 4, "sku": "AHPLBK-105"}, "ACE Pro")
        self.assertIsNone(ancien["sku"])
        self.assertIsNone(ancien["rfid"])
        releves = Releves()
        releves.noter_ace(0, {"slots": [{"index": 0, "edit_status": 0, "status": 5, "sku": "INCONNU"}]},
                          "cloud_mqtt", "2026-12-01T04:00:00Z")
        projection = releves.public()
        self.assertNotIn("INCONNU", str(projection))
        mesures = projection["ace"]["boitiers"][0]["emplacements"][0]["mesures"]
        self.assertEqual(mesures["identification"]["valeur"], {"etat": "inconnu"})

    def test_fiche_locale_modifiable_et_ambiguite(self):
        with tempfile.TemporaryDirectory() as dossier:
            depot = FichesFilament(dossier)
            identifiant = depot.modifier({"action": "enregistrer", **self.fiche()})
            fiche, = FichesFilament(dossier).lire()
            self.assertEqual(fiche["id"], identifiant)
            self.assertEqual(rapprochement(True, "FICTIF-1", [fiche])["id"], identifiant)
            depot.modifier({"action": "enregistrer", **self.fiche(nom="Une autre fiche")})
            self.assertEqual(rapprochement(True, "FICTIF-1", depot.lire()), {"etat": "ambigu"})
            depot.modifier({"action": "enregistrer", "id": identifiant, **self.fiche(temperature=41)})
            self.assertEqual(depot.lire()[0]["temperature"], 41)
            depot.modifier({"action": "supprimer", "id": identifiant})
            self.assertEqual(len(depot.lire()), 1)
            for champs in ({"photo": "PHN2Zy8+"}, {"temperature": 101}, {"nom": ""}, {"url": "https://exemple.invalid"}):
                with self.assertRaises(ValueError):
                    depot.modifier({"action": "enregistrer", **self.fiche(**champs)})


class RoutesFilaments(unittest.IsolatedAsyncioTestCase):
    async def test_stockage_local_via_les_routes_du_lecteur(self):
        with tempfile.TemporaryDirectory() as dossier, patch.dict("os.environ", {"ATELIER3D_DONNEES": dossier}):
            (Path(dossier) / "private").mkdir(mode=0o700)
            async with TestClient(TestServer(await application())) as client:
                reponse = await client.get("/filaments")
                self.assertEqual(reponse.status, 200)
                self.assertTrue((await reponse.json())["fiches"])
                reponse = await client.post("/filaments/modifier", json={
                    "action": "enregistrer", "nom": "Bobine fictive", "matiere": "PLA",
                })
                self.assertEqual(reponse.status, 200)
                identifiant = (await reponse.json())["id"]
                reponse = await client.get("/filaments", params={"ref": identifiant})
                self.assertEqual((await reponse.json())["nom"], "Bobine fictive")
                refus = await client.post("/filaments/modifier", json={
                    "action": "enregistrer", "nom": "Bobine fictive", "matiere": "PLA",
                    "photo": "PHN2Zy8+",
                })
                self.assertEqual(refus.status, 400)
