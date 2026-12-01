import tempfile
import unittest
from pathlib import Path
from unittest.mock import patch

from aiohttp.test_utils import TestClient, TestServer

from fiches_filament import FichesFilament, rapprochement
from lecteur import application
from releves import Releves, mesures_slot


class Filaments(unittest.TestCase):
    def fiche(self, **champs):
        return {"nom": "Bobine fictive", "matiere": "PLA", "sku": "FICTIF-1",
                "temperature": 42, "heures": 3, **champs}

    def test_photo_rechargee_et_retiree(self):
        image = ("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAIAAACQd1PeAAAADElEQVR4nGP4z8"
                 "AAAAMBAQDJ/pLvAAAAAElFTkSuQmCC")
        with tempfile.TemporaryDirectory() as dossier:
            depot = FichesFilament(dossier)
            identifiant = depot.modifier({"action": "enregistrer", **self.fiche(photo=image)})
            self.assertEqual(FichesFilament(dossier).lire()[0]["photo"], image)
            depot.modifier({"action": "enregistrer", "id": identifiant, **self.fiche(photo=None)})
            self.assertIsNone(FichesFilament(dossier).lire()[0]["photo"])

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
