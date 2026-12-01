import time
import unittest
from unittest.mock import AsyncMock, Mock, patch

from lecteur import Suivi
from pilotage import envoyer_une_fois


class CommandesCourantes(unittest.IsolatedAsyncioTestCase):
    async def test_ordres_fermés_et_cibles_liées(self):
        for action, ordre in (("pause", 2), ("reprise", 3), ("arreter", 4)):
            transport = AsyncMock(return_value={"code": 1, "data": {"msgid": "message-fictif"}})
            self.assertEqual(await envoyer_une_fois(transport, action, 12, 34), "acceptee")
            transport.assert_awaited_once_with({"order_id": ordre, "printer_id": 12, "project_id": 34,
                                              "data": None, "ams_info": None, "settings": None})

    def suivi(self, phase):
        suivi = Suivi(None)
        suivi.client = Mock()
        suivi.client._cloud_request_budget.acquire = AsyncMock()
        suivi.client._web_headers.return_value = {}
        suivi.client.anycubic_auth.get_auth_headers.return_value = {}
        suivi.etat, suivi.selection, suivi.cible = "disponible", "a" * 32, (12, None)
        suivi.releves.cloud({"device_status": 1, "is_printing": 2}, {"project": {"id": 34}})
        suivi.releves.machine["statut"]["valeur"] = phase
        return suivi

    async def executer(self, action, phase, pause, print_status, tache=34, **changements):
        suivi = self.suivi(phase)
        ordre = {"action": action, "imprimante": suivi.selection, "tache": 34,
                 "expireA": round(time.time() * 1000) + 10_000, **changements}
        details = {"code": 1, "data": {"id": 12, "project": {"id": tache, "print_status": print_status, "pause": pause}}}
        with (patch("lecteur.lire_details", new_callable=AsyncMock, return_value=details),
              patch("lecteur.transmettre_commande", new_callable=AsyncMock, return_value="acceptee") as emission):
            resultat = await suivi.executer_commande(ordre)
            if resultat == "acceptee":
                emission.assert_awaited_once_with({}, action, 12, 34)
            else:
                emission.assert_not_awaited()
        return resultat

    async def test_la_reprise_est_réservée_à_la_pause_confirmée(self):
        self.assertEqual(await self.executer("reprise", "en_pause", 1, 1), "acceptee")
        for arguments in (("en_pause", 0, 1), ("en_cours", 1, 1), ("pause_en_cours", 1, 1),
                           ("en_pause", None, 1), ("en_pause", 1, 2)):
            self.assertEqual(await self.executer("reprise", *arguments), "rejetee")

    async def test_arrêt_du_bon_projet_en_impression_ou_en_préparation(self):
        for phase, pause, print_status in (("en_pause", 1, 1), ("en_cours", 0, 1),
                                          ("prechauffage", 0, 6), ("nivellement", 0, 9)):
            self.assertEqual(await self.executer("arreter", phase, pause, print_status), "acceptee")
        self.assertEqual(await self.executer("arreter", "en_cours", 0, 1, tache=35), "rejetee")
        self.assertEqual(await self.executer("arreter", "en_cours", 0, 1, expireA=1), "rejetee")
        self.assertEqual(await self.executer("arreter", "telechargement", 0, 4), "rejetee")
        self.assertEqual(await self.executer("arreter", "au_repos", 0, 1), "rejetee")
