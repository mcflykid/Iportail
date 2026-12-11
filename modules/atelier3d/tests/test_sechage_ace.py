import time
import unittest
from types import SimpleNamespace
from unittest.mock import AsyncMock, patch

from lecteur import Suivi
from pilotage import envoyer_sechage
from sechage_ace import prevol_sechage


CIBLE = {"id": 12, "model": "Anycubic Kobra S1", "device_status": 1, "is_printing": 1}
ACE = {"id": 0, "model_id": 40002, "drying_status": {"status": 0}}
DETAIL = {"id": 12, "multi_color_box": [ACE], "project": {"id": 96, "print_status": 2}}


class SechageAce(unittest.IsolatedAsyncioTestCase):
    def test_seul_un_ace_qualifie_dans_un_etat_explicite_est_pilotable(self):
        plan = prevol_sechage("secher", CIBLE, DETAIL)
        self.assertEqual((plan["modele"], plan["temperature"], plan["duree"]), ("ACE 2 Pro", 45, 60))
        actif = {**DETAIL, "multi_color_box": [{**ACE, "drying_status": {"status": 1}}]}
        self.assertEqual(prevol_sechage("arreter-sechage", CIBLE, actif)["modele"], "ACE 2 Pro")
        for action, cible, detail in [
            ("secher", CIBLE, actif),
            ("arreter-sechage", CIBLE, DETAIL),
            ("secher", {**CIBLE, "is_printing": 2}, DETAIL),
            ("secher", CIBLE, {**DETAIL, "project": {"print_status": 1}}),
            ("secher", CIBLE, {**DETAIL, "fw_version": {"is_updating": True}}),
            ("secher", CIBLE, {**DETAIL, "id": 13}),
            ("secher", CIBLE, {**DETAIL, "multi_color_box": [ACE, {**ACE, "id": 1}]}),
            ("secher", CIBLE, {**DETAIL, "multi_color_box": [{**ACE, "drying_status": {}}]}),
            ("secher", CIBLE, {**DETAIL, "multi_color_box": [{**ACE, "model_id": 1}]}),
        ]:
            with self.subTest(action=action, detail=detail), self.assertRaises(ValueError):
                prevol_sechage(action, cible, detail)

    async def test_un_post_au_plus_et_parametres_fermes(self):
        envoyer = AsyncMock(side_effect=TimeoutError)
        self.assertEqual(await envoyer_sechage(envoyer, "secher", 12), "incertaine")
        envoyer.assert_awaited_once()
        ordre = envoyer.await_args.args[0]
        self.assertEqual((ordre["order_id"], ordre["printer_id"], ordre["project_id"]), (1207, 12, 0))
        self.assertEqual(ordre["data"], {"multi_color_box": [{"id": 0, "drying_status": {
            "status": 1, "target_temp": 45, "duration": 60, "remain_time": None,
        }}]})
        envoyer.reset_mock()
        self.assertEqual(await envoyer_sechage(envoyer, "arreter-sechage", 12), "incertaine")
        self.assertEqual(envoyer.await_args.args[0]["data"]["multi_color_box"][0]["drying_status"]["status"], 0)

    async def test_nouvelle_lecture_et_ordre_unique_apres_un_accuse_perdu(self):
        suivi = Suivi(None)
        suivi.entetes_pilotage = lambda: {}
        suivi.client = SimpleNamespace(revision=0, _cloud_request_budget=SimpleNamespace(acquire=AsyncMock()))
        suivi.etat, suivi.selection, suivi.cible = "disponible", "a" * 32, (12, None)
        suivi.releves.machine["statut"] = {"valeur": "au_repos"}
        details = AsyncMock(return_value={"code": 1, "data": DETAIL})
        with (patch("suivi_lancements.lire_stockage", new_callable=AsyncMock, return_value={"code": 1, "data": [CIBLE]}),
              patch("suivi_lancements.lire_details", details),
              patch("suivi_pilotage.transmettre_sechage", new_callable=AsyncMock, return_value="incertaine") as envoyer):
            fiche = await suivi.preparer_reglage_ace("secher", imprimante=suivi.selection)
            ordre = {"action": "secher", "imprimante": suivi.selection, "preuve": fiche["preuve"],
                     "expireA": round(time.time() * 1000) + 59_000}
            suivi.client.revision = 1
            self.assertEqual(await suivi.executer_reglage_ace(ordre), "rejetee")
            suivi.client.revision = 0
            details.return_value = {"code": 1, "data": {**DETAIL, "multi_color_box": [{**ACE, "drying_status": {"status": 1}}]}}
            self.assertEqual(await suivi.executer_reglage_ace(ordre), "rejetee")
            envoyer.assert_not_awaited()
            details.return_value = {"code": 1, "data": DETAIL}
            self.assertEqual(await suivi.executer_reglage_ace(ordre), "incertaine")
            envoyer.assert_awaited_once()
            self.assertEqual(await suivi.executer_reglage_ace(ordre), "rejetee")
            envoyer.assert_awaited_once()


    async def test_un_rapport_mqtt_contradictoire_recu_pendant_la_lecture_interdit_lenvoi(self):
        suivi = Suivi(None)
        suivi.entetes_pilotage = lambda: {}
        suivi.client = SimpleNamespace(revision=0, _cloud_request_budget=SimpleNamespace(acquire=AsyncMock()))
        suivi.etat, suivi.selection, suivi.cible = "disponible", "a" * 32, (12, None)
        suivi.releves.machine["statut"] = {"valeur": "au_repos"}
        details = AsyncMock(return_value={"code": 1, "data": DETAIL})

        async def cloud_en_retard(*_):
            suivi.recevoir_mqtt({"type": "multiColorBox", "action": "autoUpdateDryStatus", "state": "success",
                                 "data": {"multi_color_box": [{"id": 0, "drying_status": {"status": 1}}]}}, time.monotonic())
            return {"code": 1, "data": DETAIL}

        with (patch("suivi_lancements.lire_stockage", new_callable=AsyncMock, return_value={"code": 1, "data": [CIBLE]}),
              patch("suivi_lancements.lire_details", details),
              patch("suivi_pilotage.transmettre_sechage", new_callable=AsyncMock) as envoyer):
            fiche = await suivi.preparer_reglage_ace("secher", imprimante=suivi.selection)
            ordre = {"action": "secher", "imprimante": suivi.selection, "preuve": fiche["preuve"],
                     "expireA": round(time.time() * 1000) + 59_000}
            details.side_effect = cloud_en_retard
            self.assertEqual(await suivi.executer_reglage_ace(ordre), "rejetee")
            envoyer.assert_not_awaited()
