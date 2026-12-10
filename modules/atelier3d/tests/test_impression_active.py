import base64
import unittest
from types import SimpleNamespace
from unittest.mock import AsyncMock, patch

from apercu_impression import HOTE_APERCU, lire_png, url_apercu
from lecteur import Suivi
from releves import Releves


class ImpressionActive(unittest.IsolatedAsyncioTestCase):
    def test_suivi_et_chronologie_appartiennent_a_une_seule_tache(self):
        heure = ["2026-11-30T12:00:00Z"]
        r = Releves(lambda: heure[0])
        machine = {"device_status": 1, "is_printing": 2}
        r.cloud(machine, {"project": {"id": 7, "gcode_name": "<cube>.gcode", "remain_time": 10,
                                     "print_time": 0, "print_status": 6}})
        self.assertEqual(r.machine["fichier_actif"]["valeur"], "<cube>.gcode")
        self.assertEqual(r.machine["temps_ecoule_min"]["valeur"], 0)
        self.assertEqual(r.machine["fin_estimee"]["valeur"], "2026-11-30T12:10:00Z")
        heure[0] = "2026-11-30T12:01:00Z"
        r.mqtt({"type": "print", "action": "start", "state": "printing",
                "data": {"taskid": 7, "print_time": 1, "remain_time": 7}})
        self.assertEqual(r.machine["fin_estimee"]["valeur"], "2026-11-30T12:08:00Z")
        self.assertEqual([ligne["valeur"] for ligne in r.public()["chronologie_impression"]], ["prechauffage", "en_cours"])
        r.mqtt({"type": "print", "action": "pause", "state": "paused", "data": {"taskid": 7}})
        self.assertNotIn("fin_estimee", r.machine)
        r.mqtt({"type": "print", "action": "resume", "state": "resumed", "data": {"taskid": 7}})
        self.assertNotIn("fin_estimee", r.machine)
        heure[0] = "2026-11-30T12:02:00Z"
        r.cloud(machine, {"project": {"id": 8, "print_status": 1}})
        r.mqtt({"type": "print", "action": "start", "state": "printing",
                "data": {"taskid": 7, "print_time": 2, "remain_time": 1}})
        self.assertNotIn("fichier_actif", r.machine)
        self.assertNotIn("fin_estimee", r.machine)
        self.assertEqual([ligne["valeur"] for ligne in r.public()["chronologie_impression"]], ["en_cours"])

    def test_seul_le_stockage_documente_est_admis(self):
        self.assertEqual(url_apercu({"slice_param": '{"image_id":"image/cube.png"}'}),
                         f"https://{HOTE_APERCU}/image/cube.png")
        for img in ["http://" + HOTE_APERCU + "/a.png", "https://" + HOTE_APERCU + ".invalid/a.png",
                    f"https://user@{HOTE_APERCU}/a.png", f"https://{HOTE_APERCU}:123/a.png",
                    "https://127.0.0.1/a.png", f"https://{HOTE_APERCU}/a.svg"]:
            with self.subTest(img=img):
                self.assertIsNone(url_apercu({"img": img}))

    async def test_flux_png_borne_et_non_redirige(self):
        class Contenu:
            def __init__(self, morceaux):
                self.morceaux = morceaux

            async def iter_chunked(self, _):
                for bloc in self.morceaux:
                    yield bloc

        png = base64.b64decode("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAIAAACQd1PeAAAADElEQVR4nGP4z8AAAAMBAQDJ/pLvAAAAAElFTkSuQmCC")
        rep = SimpleNamespace(status=200, content_type="image/png", content=Contenu([png]))
        self.assertEqual(await lire_png(rep), png)
        for etat, mime, morceaux in [(302, "image/png", [png]), (200, "image/svg+xml", [png]),
                                     (200, "image/png", [b"<svg>"]), (200, "image/png", [png, b"x" * 530_000])]:
            self.assertIsNone(await lire_png(SimpleNamespace(status=etat, content_type=mime, content=Contenu(morceaux))))


    async def test_reference_de_tache_rejetee_si_la_selection_change_pendant_le_telechargement(self):
        suivi = Suivi(None)
        suivi.etat, suivi.selection, suivi.client = "disponible", "a" * 32, SimpleNamespace(revision=0)
        suivi.releves.tache = 7
        suivi.releves.apercu_impression = f"https://{HOTE_APERCU}/image/cube.png?option=fictive"
        ref = suivi.reference_apercu()

        async def changer_de_tache(_):
            suivi.releves.tache = 8
            return b"fictif"

        with patch("suivi_historique.telecharger_apercu", new_callable=AsyncMock, side_effect=changer_de_tache) as telecharger:
            self.assertIsNone(await suivi.lire_apercu("b" * 32))
            telecharger.assert_not_awaited()
            self.assertIsNone(await suivi.lire_apercu(ref))
            telecharger.assert_awaited_once()
            self.assertIsNone(await suivi.lire_apercu(ref))
            self.assertNotEqual(suivi.reference_apercu(), ref)
            self.assertNotIn("option", str(suivi.releves.public()))
