import time
import unittest
from unittest.mock import AsyncMock, Mock, patch

from lecteur import Suivi
from pilotage import envoyer_une_fois, transmettre_consigne

REPOS = {"device_status": 1, "is_printing": 1}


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
        with (patch("suivi_pilotage.lire_details", new_callable=AsyncMock, return_value=details),
              patch("suivi_pilotage.transmettre_commande", new_callable=AsyncMock, return_value="acceptee") as emission):
            resultat = await suivi.executer_commande(ordre)
            if resultat == "acceptee":
                emission.assert_awaited_once_with({}, action, 12, 34)
            else:
                emission.assert_not_awaited()
        return resultat

    def suivi_chauffe(self, statut, details, phase):
        suivi = Suivi(None)
        suivi.client = Mock(revision=1)
        suivi.client._cloud_request_budget.acquire = AsyncMock()
        suivi.client._web_headers.return_value = {}
        suivi.client.anycubic_auth.get_auth_headers.return_value = {}
        suivi.etat, suivi.selection, suivi.cible = "disponible", "a" * 32, (12, None)
        suivi.imprimantes = {suivi.selection: {"device_status": 1}}
        suivi.releves.cloud({"device_status": 1, "is_printing": statut}, details)
        suivi.releves.machine["statut"] = {"valeur": phase}
        return suivi

    async def test_chauffe_au_repos_bornee_et_distincte_de_l_inconnu(self):
        details = {"id": 12, **REPOS, "free_temp_limit": '{"nozzle_temp_limit":[180,320],"hotbed_temp_limit":[0,120]}'}
        suivi = self.suivi_chauffe(1, details, "au_repos")
        with (patch("suivi_pilotage.lire_details", new_callable=AsyncMock, return_value={"code": 1, "data": details})):
            plan = await suivi.preparer_consigne("buse", 220)
            assert plan["etat"] == "valide" and plan["tache"] is None
            assert plan["limite"] == [180, 320] and len(plan["preuve"]) == 32
            assert (await suivi.preparer_consigne("buse", 0))["etat"] == "rejet"
            assert (await suivi.preparer_consigne("plateau", 0))["etat"] == "valide"
            assert (await suivi.preparer_consigne("buse", 321))["etat"] == "rejet"
        sans_limites = self.suivi_chauffe(1, {"id": 12, **REPOS}, "au_repos")
        with patch("suivi_pilotage.lire_details", new_callable=AsyncMock,
                   return_value={"code": 1, "data": {"id": 12, **REPOS}}):
            assert (await sans_limites.preparer_consigne("buse", 220))["etat"] == "inconnu"

    async def test_chauffe_pendant_une_impression_utilise_les_limites_du_projet(self):
        details = {"id": 12, "device_status": 1, "is_printing": 2, "project": {"id": 34,
                   "settings": '{"temp_min_nozzle":180,"temp_max_nozzle":260,"temp_min_hotbed":40,"temp_max_hotbed":100}'}}
        suivi = self.suivi_chauffe(2, details, "en_cours")
        suivi.releves.tache = 34
        with patch("suivi_pilotage.lire_details", new_callable=AsyncMock, return_value={"code": 1, "data": details}):
            plan = await suivi.preparer_consigne("buse", 240)
        assert (plan["etat"], plan["tache"], plan["limite"]) == ("valide", 34, [180, 260])

    async def test_execution_exige_la_preuve_et_transmet_un_seul_ordre(self):
        details = {"id": 12, **REPOS, "free_temp_limit": '{"nozzle_temp_limit":[0,320],"hotbed_temp_limit":[0,120]}'}
        suivi = self.suivi_chauffe(1, details, "au_repos")
        with patch("suivi_pilotage.lire_details", new_callable=AsyncMock, return_value={"code": 1, "data": details}):
            plan = await suivi.preparer_consigne("buse", 220)
        ordre = {"action": "chauffer", "imprimante": suivi.selection, "cible": "buse", "valeur": 220,
                 "tache": None, "preuve": plan["preuve"], "expireA": round(time.time() * 1000) + 10_000}
        with (patch("suivi_pilotage.lire_details", new_callable=AsyncMock, return_value={"code": 1, "data": details}),
              patch("suivi_pilotage.transmettre_consigne", new_callable=AsyncMock, return_value="acceptee") as emission):
            for invalide in ({**ordre, "preuve": "b" * 32}, {**ordre, "tache": 34},
                             {**ordre, "valeur": 321}, {**ordre, "cible": "autre"},
                             {**ordre, "expireA": 1}, {**ordre, "parametre": 0}):
                assert await suivi.executer_consigne(invalide) == "rejetee"
            emission.assert_not_awaited()
            assert await suivi.executer_consigne(ordre) == "acceptee"
            emission.assert_awaited_once_with({}, 12, None, "buse", 220)

    async def test_une_limite_modifiée_entre_prévol_et_envoi_bloque_la_chauffe(self):
        details = {"id": 12, **REPOS, "free_temp_limit": '{"nozzle_temp_limit":[180,320]}'}
        suivi = self.suivi_chauffe(1, details, "au_repos")
        with patch("suivi_pilotage.lire_details", new_callable=AsyncMock, return_value={"code": 1, "data": details}):
            plan = await suivi.preparer_consigne("buse", 220)
        relu = {**details, "free_temp_limit": '{"nozzle_temp_limit":[180,200]}'}
        ordre = {"action": "chauffer", "imprimante": suivi.selection, "cible": "buse", "valeur": 220,
                 "tache": None, "preuve": plan["preuve"], "expireA": round(time.time() * 1000) + 10_000}
        with (patch("suivi_pilotage.lire_details", new_callable=AsyncMock, return_value={"code": 1, "data": relu}),
              patch("suivi_pilotage.transmettre_consigne", new_callable=AsyncMock) as emission):
            assert await suivi.executer_consigne(ordre) == "rejetee"
            emission.assert_not_awaited()

    async def test_le_detail_cloud_doit_confirmer_le_mode_et_la_tache(self):
        limites = '{"nozzle_temp_limit":[0,320],"hotbed_temp_limit":[0,120]}'
        suivi = self.suivi_chauffe(1, {"id": 12, **REPOS, "free_temp_limit": limites}, "au_repos")
        # Impression lancée depuis la machine après le dernier relevé : le portail croit encore au repos.
        lance = {"id": 12, "device_status": 1, "is_printing": 2, "free_temp_limit": limites, "project": {"id": 56}}
        with patch("suivi_pilotage.lire_details", new_callable=AsyncMock, return_value={"code": 1, "data": lance}):
            self.assertEqual(await suivi.preparer_consigne("buse", 220), {})
        plan = None
        with patch("suivi_pilotage.lire_details", new_callable=AsyncMock,
                   return_value={"code": 1, "data": {"id": 12, **REPOS, "free_temp_limit": limites}}):
            plan = await suivi.preparer_consigne("buse", 220)
        ordre = {"action": "chauffer", "imprimante": suivi.selection, "cible": "buse", "valeur": 220,
                 "tache": None, "preuve": plan["preuve"], "expireA": round(time.time() * 1000) + 10_000}
        with (patch("suivi_pilotage.lire_details", new_callable=AsyncMock, return_value={"code": 1, "data": lance}),
              patch("suivi_pilotage.transmettre_consigne", new_callable=AsyncMock) as emission):
            assert await suivi.executer_consigne(ordre) == "rejetee"
            emission.assert_not_awaited()
        # En impression, un nouveau projet ne valide pas une consigne liée à l’ancienne tâche.
        projet = {"settings": '{"temp_min_nozzle":180,"temp_max_nozzle":260}'}
        en_tache = self.suivi_chauffe(2, {"id": 12, "device_status": 1, "is_printing": 2,
                                          "project": {"id": 34, **projet}}, "en_cours")
        en_tache.releves.tache = 34
        nouveau = {"id": 12, "device_status": 1, "is_printing": 2, "project": {"id": 78, **projet}}
        with patch("suivi_pilotage.lire_details", new_callable=AsyncMock, return_value={"code": 1, "data": nouveau}):
            self.assertEqual(await en_tache.preparer_consigne("buse", 220), {})
        for inconnu in ({"id": 12}, {"id": 12, "device_status": 0, "is_printing": 1}):
            with patch("suivi_pilotage.lire_details", new_callable=AsyncMock, return_value={"code": 1, "data": inconnu}):
                self.assertEqual(await suivi.preparer_consigne("plateau", 60), {})

    async def test_les_cinq_secondes_partent_de_l_envoi_anycubic(self):
        details = {"id": 12, **REPOS, "free_temp_limit": '{"nozzle_temp_limit":[0,320],"hotbed_temp_limit":[0,120]}'}
        suivi = self.suivi_chauffe(1, details, "au_repos")
        horloge = [100.0]
        with (patch("lecteur.time.monotonic", lambda: horloge[0]),
              patch("suivi_pilotage.lire_details", new_callable=AsyncMock, return_value={"code": 1, "data": details})):
            plans = [await suivi.preparer_consigne("buse", valeur) for valeur in (200, 210)]
        ordres = [{"action": "chauffer", "imprimante": suivi.selection, "cible": "buse", "valeur": plan["valeur"],
                   "tache": None, "preuve": plan["preuve"], "expireA": round(time.time() * 1000) + 30_000} for plan in plans]

        async def relecture_lente(*_arguments):
            # Le prévol Cloud du premier ordre dure 6 s : le délai ne doit pas être déjà consommé à l’envoi.
            horloge[0] += 3
            return {"code": 1, "data": details}

        envois = []
        async def emettre(*arguments):
            envois.append(horloge[0])
            return "acceptee"

        with (patch("lecteur.time.monotonic", lambda: horloge[0]),
              patch("suivi_pilotage.lire_details", side_effect=relecture_lente),
              patch("suivi_pilotage.transmettre_consigne", side_effect=emettre)):
            suivi.client._cloud_request_budget.acquire = AsyncMock(side_effect=lambda: horloge.__setitem__(0, horloge[0] + 3))
            assert await suivi.executer_consigne(ordres[0]) == "acceptee"
            horloge[0] += 1
            # Deuxième confirmation préparée à l’avance : 1 s après l’envoi précédent, elle est refusée.
            assert await suivi.executer_consigne(ordres[1]) == "rejetee"
        assert len(envois) == 1

    async def test_ventilation_vise_le_seul_ventilateur_declare(self):
        details = {"id": 12, **REPOS}
        suivi = self.suivi_chauffe(1, details, "au_repos")
        with patch("suivi_pilotage.lire_details", new_callable=AsyncMock, return_value={"code": 1, "data": details}):
            # Aucun relevé de ventilateur : la borne reste inconnue, rien n’est inventé.
            assert (await suivi.preparer_consigne("piece", 40))["etat"] == "inconnu"
            suivi.releves.machine["ventilateur_piece_pct"] = {"valeur": 0}
            plan = await suivi.preparer_consigne("piece", 40)
            assert (plan["etat"], plan["limite"]) == ("valide", [0, 100])
            assert (await suivi.preparer_consigne("piece", 101))["etat"] == "rejet"
            assert (await suivi.preparer_consigne("caisson", 40))["etat"] == "inconnu"
        ordre = {"action": "ventiler", "imprimante": suivi.selection, "cible": "piece", "valeur": 40,
                 "tache": None, "preuve": plan["preuve"], "expireA": round(time.time() * 1000) + 10_000}
        with (patch("suivi_pilotage.lire_details", new_callable=AsyncMock, return_value={"code": 1, "data": details}),
              patch("suivi_pilotage.transmettre_consigne", new_callable=AsyncMock, return_value="acceptee") as emission):
            # Une action d’une autre famille ne peut pas viser un ventilateur.
            assert await suivi.executer_consigne({**ordre, "action": "chauffer"}) == "rejetee"
            emission.assert_not_awaited()
            assert await suivi.executer_consigne(ordre) == "acceptee"
            emission.assert_awaited_once_with({}, 12, None, "piece", 40)

    async def test_ventilation_en_impression_suit_les_bornes_du_projet(self):
        details = {"id": 12, "device_status": 1, "is_printing": 2, "project": {"id": 34, "fan_limit": [20, 80]}}
        suivi = self.suivi_chauffe(2, details, "en_cours")
        suivi.releves.tache = 34
        suivi.releves.machine["ventilateur_piece_pct"] = {"valeur": 50}
        with patch("suivi_pilotage.lire_details", new_callable=AsyncMock, return_value={"code": 1, "data": details}):
            plan = await suivi.preparer_consigne("piece", 60)
            assert (plan["etat"], plan["tache"], plan["limite"]) == ("valide", 34, [20, 80])
            assert (await suivi.preparer_consigne("piece", 90))["etat"] == "rejet"

    async def test_eclairage_au_repos_et_en_impression_sur_le_canal_2(self):
        details = {"id": 12, **REPOS}
        suivi = self.suivi_chauffe(1, details, "au_repos")
        with patch("suivi_pilotage.lire_details", new_callable=AsyncMock, return_value={"code": 1, "data": details}):
            plan = await suivi.preparer_consigne("lumiere", 1)
            assert (plan["etat"], plan["limite"], plan["tache"]) == ("valide", [0, 1], None)
            assert (await suivi.preparer_consigne("lumiere", 2))["etat"] == "rejet"
        ordre = {"action": "eclairer", "imprimante": suivi.selection, "cible": "lumiere", "valeur": 1,
                 "tache": None, "preuve": plan["preuve"], "expireA": round(time.time() * 1000) + 10_000}
        with (patch("suivi_pilotage.lire_details", new_callable=AsyncMock, return_value={"code": 1, "data": details}),
              patch("suivi_pilotage.transmettre_consigne", new_callable=AsyncMock, return_value="acceptee") as emission):
            # Une famille ne peut pas viser la cible d’une autre.
            assert await suivi.executer_consigne({**ordre, "action": "ventiler"}) == "rejetee"
            emission.assert_not_awaited()
            assert await suivi.executer_consigne(ordre) == "acceptee"
            emission.assert_awaited_once_with({}, 12, None, "lumiere", 1)
        en_cours = {"id": 12, "device_status": 1, "is_printing": 2, "project": {"id": 34}}
        en_tache = self.suivi_chauffe(2, en_cours, "en_cours")
        en_tache.releves.tache = 34
        with patch("suivi_pilotage.lire_details", new_callable=AsyncMock, return_value={"code": 1, "data": en_cours}):
            plan = await en_tache.preparer_consigne("lumiere", 0)
            assert (plan["etat"], plan["tache"]) == ("valide", 34)

    async def test_vitesse_seulement_en_impression_et_dans_les_modes_du_projet(self):
        repos = {"id": 12, **REPOS}
        suivi = self.suivi_chauffe(1, repos, "au_repos")
        with patch("suivi_pilotage.lire_details", new_callable=AsyncMock, return_value={"code": 1, "data": repos}):
            # Au repos : hors état, aucun plan.
            assert (await suivi.preparer_consigne("mode", 1))["etat"] == "inconnu"
        modes = '[{"print_speed_mode":0,"title":"Quiet"},{"print_speed_mode":2,"title":"Sport"}]'
        details = {"id": 12, "device_status": 1, "is_printing": 2,
                   "project": {"id": 34, "settings": '{"available_print_speed_modes":' + modes + '}'}}
        en_tache = self.suivi_chauffe(2, details, "en_cours")
        en_tache.releves.tache = 34
        with patch("suivi_pilotage.lire_details", new_callable=AsyncMock, return_value={"code": 1, "data": details}):
            plan = await en_tache.preparer_consigne("mode", 2)
            assert (plan["etat"], plan["tache"], plan["limite"]) == ("valide", 34, [0, 2])
            assert (await en_tache.preparer_consigne("mode", 1))["etat"] == "rejet"
        ordre = {"action": "regler-vitesse", "imprimante": en_tache.selection, "cible": "mode", "valeur": 2,
                 "tache": 34, "preuve": plan["preuve"], "expireA": round(time.time() * 1000) + 10_000}
        with (patch("suivi_pilotage.lire_details", new_callable=AsyncMock, return_value={"code": 1, "data": details}),
              patch("suivi_pilotage.transmettre_consigne", new_callable=AsyncMock, return_value="acceptee") as emission):
            assert await en_tache.executer_consigne({**ordre, "action": "chauffer"}) == "rejetee"
            emission.assert_not_awaited()
            assert await en_tache.executer_consigne(ordre) == "acceptee"
            emission.assert_awaited_once_with({}, 12, 34, "mode", 2)

    async def test_transmettre_eclairage_envoie_l_ordre_1233(self):
        envois = []

        async def requete(methode, adresse, en_tetes, corps=None):
            envois.append(corps)
            return {"code": 1, "data": "ordre"}
        with patch("pilotage._requete_cloud", side_effect=requete):
            await transmettre_consigne({}, 12, 34, "lumiere", 0)
        assert envois == [{"order_id": 1233, "printer_id": 12, "project_id": 0,
                           "data": {"type": 2, "status": 0, "brightness": 0}}]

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
