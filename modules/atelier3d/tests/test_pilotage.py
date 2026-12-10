import time
import unittest
from unittest.mock import AsyncMock, patch

from anycubic.http_transport import ResolveurPublic
from pilotage import HOTE, envoyer_une_fois, transmettre_consigne


class TransportFictif(unittest.IsolatedAsyncioTestCase):
    async def test_enveloppe_fermee_pour_la_pause(self):
        transport = AsyncMock(return_value={"code": 1, "data": {"msgid": "confirmation-fictive"}})
        self.assertEqual(await envoyer_une_fois(transport, "pause", 12, 34), "acceptee")
        transport.assert_awaited_once_with({"order_id": 2, "printer_id": 12, "project_id": 34,
                                          "data": None, "ams_info": None, "settings": None})

    async def test_pas_de_parametre_libre_ni_de_rejeu_apres_echec(self):
        transport = AsyncMock(side_effect=TimeoutError)
        for action, imprimante, tache in (("autre", 12, 34), ("pause", True, 34), ("pause", 12, 0)):
            with self.assertRaises(ValueError):
                await envoyer_une_fois(transport, action, imprimante, tache)
        transport.assert_not_awaited()
        self.assertEqual(await envoyer_une_fois(transport, "pause", 12, 34), "incertaine")
        self.assertEqual(transport.await_count, 1)

    async def test_resolution_epingle_les_adresses_et_refuse_un_lot_mixte(self):
        resolveur = AsyncMock()
        attendu = [{"host": "1.1.1.1"}]
        resolveur.resolve.return_value = attendu
        filtre = ResolveurPublic(resolveur, HOTE)
        self.assertEqual(await filtre.resolve("cloud-universe.anycubic.com", 443), attendu)
        with self.assertRaises(OSError):
            await filtre.resolve("fictif.invalid", 443)
        with self.assertRaises(OSError):
            await filtre.resolve("cloud-universe.anycubic.com", 80)
        for hote in ("127.0.0.1", "10.0.0.1", "::ffff:127.0.0.1", "224.0.1.1"):
            resolveur.resolve.return_value = [*attendu, {"host": hote}]
            with self.assertRaises(OSError):
                await filtre.resolve("cloud-universe.anycubic.com", 443)


class TransportConsigne(unittest.IsolatedAsyncioTestCase):
    async def test_une_seule_trame_par_cible_et_par_contexte(self):
        accepte = AsyncMock(return_value={"code": 1, "data": {"msgid": "message-fictif"}})
        with patch("pilotage._requete_cloud", accepte):
            self.assertEqual(await transmettre_consigne({}, 12, None, "buse", 220), "acceptee")
            self.assertEqual(accepte.await_args.args[0], "POST")
            self.assertEqual(accepte.await_args.kwargs["corps"]["order_id"], "1216")
            self.assertEqual(accepte.await_args.kwargs["corps"]["data"],
                             {"type": 0, "target_nozzle_temp": 220, "target_hotbed_temp": 0})
            self.assertEqual(await transmettre_consigne({}, 12, 34, "plateau", 0), "acceptee")
            self.assertEqual(accepte.await_args.kwargs["corps"],
                             {"order_id": 6, "printer_id": 12, "project_id": 34,
                              "data": {"settings": {"target_hotbed_temp": 0}}})
        for arguments in ((12, None, "autre", 220), (12, 0, "buse", 220), (12, None, "buse", True)):
            with self.subTest(arguments=arguments), self.assertRaises(ValueError):
                await transmettre_consigne({}, *arguments)
        accepte.assert_awaited()


class TestLimitesChauffe(unittest.TestCase):
    def test_releve_expose_les_bornes_sans_valeur_inventee(self):
        from releves import Releves

        releves = Releves()
        releves.cloud({"device_status": 1, "is_printing": 1},
                      {"id": 12, "free_temp_limit": '{"nozzle_temp_limit":[180,320],'
                                                    '"hotbed_temp_limit":[30,120]}'})
        self.assertEqual(releves.public()["limites_chauffe"],
                         {"repos": {"target_nozzle_temp": [180, 320], "target_hotbed_temp": [30, 120]},
                          "impression": {}})
        releves.cloud({"device_status": 1, "is_printing": 1}, {"id": 12})
        self.assertEqual(releves.public()["limites_chauffe"], {"repos": {}, "impression": {}})


class OrdrePause(unittest.IsolatedAsyncioTestCase):
    async def test_refuse_tache_ambigue_remplacee_ou_terminee_sans_emettre(self):
        from unittest.mock import Mock, patch
        from lecteur import Suivi

        suivi = Suivi(None)
        suivi.client = Mock()
        suivi.client._cloud_request_budget.acquire = AsyncMock()
        suivi.client._web_headers.return_value = {}
        suivi.client.anycubic_auth.get_auth_headers.return_value = {}
        suivi.etat = "disponible"
        suivi.selection = "a" * 32
        suivi.cible = (12, None)
        suivi.releves.cloud({"device_status": 1, "is_printing": 2}, {"project": {"id": 34}})
        ordre = {"action": "pause", "imprimante": suivi.selection, "tache": 34,
                 "expireA": round(time.time() * 1000) + 10_000}

        def detail(**projet):
            return {"code": 1, "data": {"id": 12, "project": projet}}

        with (patch("suivi_pilotage.lire_details", new_callable=AsyncMock) as lire,
              patch("suivi_pilotage.transmettre_commande", new_callable=AsyncMock) as transmettre):
            for projet in (dict(id=34, print_status=1), dict(id=35, print_status=1, pause=0),
                           dict(id=34, print_status=2, pause=0), dict(id=34, print_status=1, pause=1)):
                lire.return_value = detail(**projet)
                self.assertEqual(await suivi.executer_commande(ordre), "rejetee")
            lire.return_value = detail(id=34, print_status=1, pause=0)
            for invalide in ({**ordre, "imprimante": "b" * 32}, {**ordre, "action": "reprise"},
                             {**ordre, "parametre": 0}, {**ordre, "expireA": 1}):
                self.assertEqual(await suivi.executer_commande(invalide), "rejetee")
            transmettre.assert_not_awaited()
            etat = await suivi.lire_etat_pilotage("pause")
            self.assertEqual((etat["imprimante"], etat["tache"], etat["phase"]),
                             (suivi.selection, 34, "en_cours"))
            transmettre.return_value = "acceptee"
            self.assertEqual(await suivi.executer_commande(ordre), "acceptee")
            transmettre.assert_awaited_once_with({}, "pause", 12, 34)
            from anycubic.http_transport import AnycubicRateLimited
            transmettre.reset_mock()
            suivi.client._cloud_request_budget.acquire.side_effect = [None, AnycubicRateLimited(10)]
            self.assertEqual(await suivi.executer_commande(ordre), "rejetee")
            transmettre.assert_not_awaited()
            suivi.client._cloud_request_budget.acquire.side_effect = None
            transmettre.side_effect = AnycubicRateLimited(15)
            self.assertEqual(await suivi.executer_commande(ordre), "incertaine")
            suivi.client._cloud_request_budget.defer.assert_called_once_with(15)
            transmettre.assert_awaited_once()

    async def test_le_mqtt_peut_annuler_pendant_la_relecture_du_cloud(self):
        from unittest.mock import Mock, patch
        from lecteur import Suivi

        suivi = Suivi(None)
        suivi.client = Mock()
        suivi.client._cloud_request_budget.acquire = AsyncMock()
        suivi.client._web_headers.return_value = {}
        suivi.client.anycubic_auth.get_auth_headers.return_value = {}
        suivi.etat, suivi.selection, suivi.cible = "disponible", "a" * 32, (12, None)
        suivi.releves.cloud({"device_status": 1, "is_printing": 2}, {"project": {"id": 34}})

        async def lire(*_):
            suivi.releves.mqtt({"type": "print", "action": "stop", "state": "stoped", "data": {"taskid": 34}})
            return {"code": 1, "data": {"id": 12, "project": {"id": 34, "print_status": 1, "pause": 0}}}

        with (patch("suivi_pilotage.lire_details", side_effect=lire),
              patch("suivi_pilotage.transmettre_commande", new_callable=AsyncMock) as transmettre):
            self.assertEqual(await suivi.executer_commande({"action": "pause", "imprimante": "a" * 32, "tache": 34,
                                                           "expireA": round(time.time() * 1000) + 10_000}),
                             "rejetee")
            transmettre.assert_not_awaited()
