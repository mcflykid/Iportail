import unittest
from types import SimpleNamespace
from unittest.mock import AsyncMock, patch

from impressions import detail_historique
from lecteur import Suivi
from pilotage import HISTORIQUE_DETAIL_CLOUD, lire_fiche_cloud
from apercu_impression import HOTE_APERCU


LIGNES = [
    {"printer_id": 12, "taskid": 41, "id": 5, "task_name": "cube.gcode", "print_status": 2,
     "start_time": 1796036400, "end_time": 1796036520, "print_time": 1},
    {"printer_id": 12, "taskid": 42, "id": 6, "task_name": "cube.gcode", "print_status": 3,
     "print_time": 0, "reason": "10107"},
]


class DetailHistorique(unittest.IsolatedAsyncioTestCase):
    def test_masse_duree_et_diagnostic_gardent_leur_sens(self):
        fiche = detail_historique(LIGNES[0], {"total_filament_used": 0, "estimated_time_s": 180,
                                             "reason_desc": "https://prive.invalid/fictif"})
        self.assertEqual(fiche["minutes"], 2)
        self.assertEqual(fiche["origine_duree"], "intervalle")
        self.assertEqual(fiche["grammes"], 0)
        self.assertEqual(fiche["estimation_minutes"], 3)
        self.assertIsNone(fiche["code_erreur"])
        self.assertNotIn("prive", str(fiche))
        fiche = detail_historique(LIGNES[1], {"material": 350, "material_unit": "m"})
        self.assertEqual(fiche["minutes"], 0)
        self.assertEqual(fiche["origine_duree"], "rapport")
        self.assertEqual(fiche["code_erreur"], 10107)
        self.assertIsNone(fiche["grammes"])

    async def test_homonymes_et_refus_du_detail_dune_autre_tache(self):
        suivi = Suivi(None)
        suivi.etat, suivi.selection, suivi.cible = "disponible", "a" * 32, (12, None)
        suivi.entetes_pilotage = lambda: {}
        suivi.client = SimpleNamespace(revision=0, lire=AsyncMock(return_value=LIGNES),
                                       _cloud_request_budget=SimpleNamespace(acquire=AsyncMock()))
        lire = AsyncMock(side_effect=[
            {"code": 1, "data": {"taskid": 41, "printer_id": 12, "total_filament_used": 8}},
            {"code": 1, "data": {"taskid": 41, "printer_id": 12, "total_filament_used": 18}},
        ])
        with patch("suivi_historique.lire_fiche_cloud", lire):
            resultat = await suivi.lire_historique(suivi.selection, 1)
            refs = [ligne["reference"] for ligne in resultat["impressions"]]
            self.assertNotEqual(refs[0], refs[1])
            premiere = await suivi.lire_detail_historique(refs[0])
            self.assertEqual(premiere["fiche"]["grammes"], 8)
            self.assertEqual(lire.await_args.args, ({}, 41))
            seconde = await suivi.lire_detail_historique(refs[1])
            self.assertEqual(seconde["fiche"]["etat"], "arretee")
            self.assertIsNone(seconde["fiche"]["grammes"])
            self.assertEqual(lire.await_args.args, ({}, 42))
            suivi.selection = "b" * 32
            self.assertEqual((await suivi.lire_detail_historique(refs[0]))["etat"], "fiche_indisponible")
            self.assertEqual(lire.await_count, 2)

    async def test_apercu_historique_lie_a_la_tache_et_inaccessible_apres_changement(self):
        suivi = Suivi(None)
        suivi.etat, suivi.selection, suivi.cible = "disponible", "a" * 32, (12, None)
        suivi.entetes_pilotage = lambda: {}
        image = f"https://{HOTE_APERCU}/image/fictive.png"
        suivi.client = SimpleNamespace(revision=0, lire=AsyncMock(return_value=LIGNES),
                                       _cloud_request_budget=SimpleNamespace(acquire=AsyncMock()))
        ref = (await suivi.lire_historique(suivi.selection, 1))["impressions"][0]["reference"]
        detail = {"code": 1, "data": {"task_id": 41, "printer_id": 12, "img": image, "material": "0,125 kg"}}
        with patch("suivi_historique.lire_fiche_cloud", new_callable=AsyncMock, return_value=detail):
            fiche = (await suivi.lire_detail_historique(ref))["fiche"]
        self.assertTrue(fiche["apercu"])
        self.assertEqual(fiche["grammes"], 125)
        self.assertNotIn(image, str(fiche))
        with patch("suivi_historique.telecharger_apercu", new_callable=AsyncMock, return_value=b"PNG fictif") as telecharger:
            self.assertEqual(await suivi.lire_apercu(ref), ("png", b"PNG fictif"))
            telecharger.assert_awaited_once_with(image)
            suivi.client.revision = 1
            self.assertIsNone(await suivi.lire_apercu(ref))
            telecharger.assert_awaited_once()


    async def test_le_detail_ne_peut_appeler_que_sa_route_cloud_en_lecture(self):
        with patch("pilotage._requete_cloud", new_callable=AsyncMock) as transport:
            with self.assertRaises(ValueError):
                await lire_fiche_cloud({}, "41")
            transport.assert_not_awaited()
            await lire_fiche_cloud({}, 41)
            transport.assert_awaited_once_with("GET", HISTORIQUE_DETAIL_CLOUD, {}, query={"task_id": 41})
