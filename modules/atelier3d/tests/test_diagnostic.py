import json
import time
import unittest
from unittest.mock import patch

from aiohttp.test_utils import TestClient, TestServer

from lecteur import Suivi, application

SECRET = "valeur-secrete-fictive"


def rapport(**champs):
    return {"type": "tempature", "action": "report", "state": "done", "timestamp": time.time(),
            "data": {"curr_nozzle_temp": 211, "note": SECRET}, **champs}


class DiagnosticSuivi(unittest.TestCase):
    def suivi(self):
        suivi = Suivi(None)
        suivi.etat, suivi.cible = "disponible", (12, None)
        return suivi

    def test_la_capture_ne_garde_que_les_formes_et_se_limite_a_l_imprimante_suivie(self):
        suivi = self.suivi()
        suivi.recevoir_mqtt(rapport(), time.monotonic())
        self.assertIsNone(suivi.diagnostic()["capture"])
        suivi.capture.demarrer(12)
        suivi.recevoir_mqtt(rapport(), time.monotonic())
        suivi.cible = (13, None)
        suivi.recevoir_mqtt(rapport(), time.monotonic())
        suivi.cible = (12, None)
        capture = suivi.diagnostic()["capture"]
        self.assertEqual(capture["recus"], {"mqtt": 1, "cloud": 0})
        texte = json.dumps(suivi.diagnostic(), ensure_ascii=False)
        self.assertNotIn(SECRET, texte)
        self.assertNotIn("211", texte)
        self.assertEqual(capture["echantillons"]["mqtt"][0]["nature"], "tempature")

    def test_ecart_d_horloge_et_constats(self):
        suivi = self.suivi()
        suivi.recevoir_mqtt(rapport(timestamp=time.time() - 600), time.monotonic())
        diagnostic = suivi.diagnostic()
        self.assertLess(diagnostic["ecart_horloge_s"], -500)
        self.assertIn("horloge_decalee", diagnostic["constats"])
        suivi.changer_releves()
        self.assertIsNone(suivi.diagnostic()["ecart_horloge_s"])

    def test_rapport_sans_horodatage_exploitable_ne_change_rien(self):
        suivi = self.suivi()
        suivi.recevoir_mqtt(rapport(timestamp="hier"), time.monotonic())
        self.assertIsNone(suivi.diagnostic()["ecart_horloge_s"])

    def test_date_de_lecture_vide_ou_mal_formee_donne_un_etat_degrade(self):
        suivi = self.suivi()
        for valeur in ("", "pas-une-date", "2026-13-45T99:00:00", 12345, None):
            suivi.derniere_actualisation = valeur
            diagnostic = suivi.diagnostic()
            self.assertIsNone(diagnostic["age_cloud_s"], valeur)
            self.assertNotIn("cloud_ancien", diagnostic["constats"])
        suivi.derniere_actualisation = "2020-01-01T00:00:00"
        self.assertIn("cloud_ancien", suivi.diagnostic()["constats"])


class DiagnosticRoutes(unittest.IsolatedAsyncioTestCase):
    async def test_lecture_et_demarrage_de_la_capture_sans_ordre_machine(self):
        suivi = Suivi(None)
        with patch("lecteur.Suivi", return_value=suivi), patch.dict("os.environ", {"ATELIER3D_COMMANDES": "0"}):
            async with TestClient(TestServer(await application())) as http:
                self.assertEqual((await http.get("/diagnostic?x=1")).status, 400)
                lecture = await http.get("/diagnostic")
                self.assertEqual(lecture.status, 200)
                self.assertEqual((await lecture.json())["capture"], None)
                # Sans imprimante suivie, la capture est refusée.
                self.assertEqual((await http.post("/diagnostic/capture", json={})).status, 409)
                suivi.cible = (12, None)
                self.assertEqual((await http.post("/diagnostic/capture", json={"x": 1})).status, 400)
                self.assertEqual((await http.post("/diagnostic/capture?x=1", json={})).status, 400)
                demarrage = await http.post("/diagnostic/capture", json={})
                self.assertEqual((demarrage.status, await demarrage.json()), (200, {"etat": "demarree"}))
                suivi.recevoir_mqtt(rapport(), time.monotonic())
                capture = (await (await http.get("/diagnostic")).json())["capture"]
                self.assertTrue(capture["en_cours"])
                self.assertEqual(capture["recus"]["mqtt"], 1)
                self.assertEqual((await http.get("/diagnostic/capture")).status, 405)
