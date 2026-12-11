import asyncio
import base64
import json
import os
import ssl
import subprocess
import sys
from pathlib import Path
import tempfile
import time
import unittest
from unittest.mock import AsyncMock, Mock, patch

from aiohttp.test_utils import TestClient, TestServer
from paho.mqtt.client import CallbackAPIVersion

from anycubic.account_auth import AccountLoginRejected, UC
from anycubic.http_transport import AnycubicHTTPUnauthorized
from anycubic_cloud_api.const.api_endpoints import API_ENDPOINT
from impressions import compteurs, historique
from lecteur import Client, ClientMqtt, Compte, Suivi, application
from releves import Releves

INSTANT = "2026-11-30T16:00:00.000Z"
KOBRA = {"id": 21, "model": "Anycubic Kobra S1", "device_status": 1,
         "machine_type": 9, "key": "fictive", "is_printing": 1}
DETAIL = {"id": 21, "parameter": {"curr_nozzle_temp": 21},
          "multi_color_box": [{"id": 0, "model_id": 40002, "temp": 24}]}


class Projection(unittest.TestCase):
    def test_suivi_couches_et_temps_par_tache(self):
        releves = Releves(lambda: INSTANT)
        actif = {**KOBRA, "is_printing": 2}

        def detail(**projet):
            releves.cloud(actif, {"project": projet})

        def mqtt(action, etat, **donnees):
            releves.mqtt({"type": "print", "action": action, "state": etat, "data": donnees})

        def valeurs():
            return {cle: releves.machine[cle]["valeur"] for cle in
                    ("temps_restant_min", "couche_actuelle", "couches_total") if cle in releves.machine}

        detail(id=10, taskid=20, remain_time="25", settings='{"curr_layer":"9","total_layers":24}')
        mqtt("update", "updated", taskid=20, curr_layer=22)
        self.assertEqual(valeurs(), {"temps_restant_min": 25, "couche_actuelle": 9, "couches_total": 24})
        mqtt("update", "updated", taskid="10", remain_time=0, curr_layer=10)
        self.assertEqual(valeurs(), {"temps_restant_min": 0, "couche_actuelle": 10, "couches_total": 24})
        self.assertEqual(releves.machine["couche_actuelle"]["source"], "cloud_mqtt")
        releves.horloge = lambda: "2026-11-30T16:00:10.000Z"
        detail(id=10, taskid=20, remain_time=25, settings={"curr_layer": 9})
        self.assertEqual(valeurs(), {"temps_restant_min": 0, "couche_actuelle": 10, "couches_total": 24})
        mqtt("update", "updated", taskid=10, remain_time=-1, curr_layer=25)
        self.assertEqual(releves.machine["couche_actuelle"]["horodatage"], INSTANT)
        mqtt("start", "finished", taskid=99)
        self.assertEqual(valeurs()["couche_actuelle"], 10)
        mqtt("start", "finished", taskid=10)
        mqtt("update", "updated", taskid=10, remain_time=12, curr_layer=18)
        detail(id=10, taskid=20, remain_time=2, settings={"curr_layer": 23, "total_layers": 24})
        self.assertEqual(valeurs(), {})
        detail(taskid=11, remain_time=-1, settings={"curr_layer": 0, "total_layers": 8})
        mqtt("update", "updated", taskid=10, remain_time=10)
        self.assertEqual(valeurs(), {"couche_actuelle": 0, "couches_total": 8})
        releves.cloud(KOBRA, {})
        self.assertEqual(valeurs(), {})

    def test_bobines_par_boitier_et_rapport_mqtt_partiel(self):
        releves = Releves(lambda: INSTANT)
        releves.cloud(KOBRA, {"multi_color_box": [
            {"id": 0, "model_id": 40002, "slots": [
                {"index": 0, "type": "PLA", "color": [12, 45, 98], "edit_status": 0,
                 "status": 5, "consumables_percent": 0},
                {"index": 1, "type": "PETG", "color": [8, 90, 3], "edit_status": 2},
            ]},
            {"id": 2, "model_id": 40002, "slots": [
                {"index": 0, "type": "ABS", "status": 5, "edit_status": 1, "consumables_percent": 72},
            ]},
        ]})
        premier, second = releves.public()["ace"]["boitiers"]
        self.assertEqual(second["numero"], 3)
        bobine, vide = premier["emplacements"]
        self.assertEqual(bobine["mesures"]["matiere"]["valeur"], "PLA")
        self.assertEqual(bobine["mesures"]["couleurs"]["valeur"], ["#0C2D62"])
        self.assertEqual(bobine["mesures"]["quantite_pct"]["valeur"], 0)
        self.assertEqual(vide["mesures"]["occupation"]["valeur"], "vide")
        self.assertNotIn("matiere", vide["mesures"])
        self.assertEqual(second["emplacements"][0]["mesures"]["quantite_non_qualifiee"]["valeur"], True)

        plus_tard = "2026-11-30T16:05:00.000Z"
        releves.horloge = lambda: plus_tard
        releves.mqtt({"type": "multiColorBox", "action": "autoUpdateDryStatus", "state": "success",
                      "data": {"multi_color_box": [{"id": 2, "drying_status": {"status": 1}}]}})
        releves.mqtt({"type": "multiColorBox", "action": "autoUpdateInfo", "state": "done",
                      "data": {"id": 0, "slots": [{"index": 0, "type": "ASA", "edit_status": 1,
                      "color_group": [[185, 90, 30, 255], [3, 10, 36, 255]]}]}})
        premier, second = releves.public()["ace"]["boitiers"]
        bobine, vide = premier["emplacements"]
        self.assertEqual(bobine["mesures"]["matiere"], {
            "valeur": "ASA", "horodatage": plus_tard, "source": "cloud_mqtt",
        })
        self.assertNotIn("quantite_pct", bobine["mesures"])
        self.assertEqual(bobine["mesures"]["couleurs"]["valeur"], ["#B95A1E", "#030A24"])
        self.assertEqual(vide["mesures"]["occupation"]["horodatage"], INSTANT)
        self.assertEqual(second["emplacements"][0]["mesures"]["matiere"]["horodatage"], INSTANT)
        self.assertEqual(second["mesures"]["sechage"]["valeur"], "en_cours")

        releves.mqtt({"type": "multiColorBox", "action": "refresh", "state": "success",
                      "data": {"multi_color_box": [{"id": 0, "slots": [{"type": "ABS"}]}]}})
        self.assertEqual(releves.ace[0]["emplacements"][1]["matiere"]["valeur"], "ASA")
        self.assertEqual([box["numero"] for box in releves.public()["ace"]["boitiers"]], [1, 3])
        releves.mqtt({"type": "multiColorBox", "action": "refresh", "state": "success",
                      "data": {"multi_color_box": [{"id": 2, "slots": [
                          {"index": 0, "edit_status": 2, "type": "ABS"},
                      ]}]}})
        self.assertEqual(releves.ace[2]["emplacements"][1]["occupation"]["valeur"], "vide")
        releves.cloud(KOBRA, {"multi_color_box": [{"id": 0, "temp": 18}]})
        self.assertEqual([box["numero"] for box in releves.public()["ace"]["boitiers"]], [1])

    def test_compteurs_cumules_distincts_des_valeurs_absentes(self):
        self.assertEqual(compteurs({"print_count": "0", "print_totaltime": "12hour15min",
                                    "material_used": "850 g"}),
                         {"impressions_total": 0, "impressions_minutes": 735, "filament_kg": 0.85})
        self.assertEqual(compteurs({"print_count": False, "print_totaltime": "NaN", "material_used": "-1 kg"}),
                         {"impressions_total": None, "impressions_minutes": None, "filament_kg": None})

    def test_mesures_independantes_et_ace_partiel(self):
        r = Releves(lambda: INSTANT)
        r.cloud(KOBRA, DETAIL)
        a = r.public()["ace"]["boitiers"][0]
        self.assertEqual(a["modele"], "ACE 2 Pro")
        self.assertEqual(a["mesures"]["temperature_c"]["valeur"], 24)
        self.assertNotIn("humidite_pct", a["mesures"])
        r.horloge = lambda: "2026-11-30T16:01:00.000Z"
        r.mqtt({"type": "multiColorBox", "action": "autoUpdateInfo", "state": "done",
                "data": {"id": 0, "humidity": 0}})
        a = r.public()["ace"]["boitiers"][0]
        self.assertEqual(a["mesures"]["temperature_c"]["horodatage"], INSTANT)
        self.assertEqual(a["mesures"]["humidite_pct"]["valeur"], 0)
        self.assertEqual(a["mesures"]["humidite_pct"]["source"], "cloud_mqtt")
        self.assertEqual(r.machine["buse_c"]["valeur"], 21)

    def test_un_acquittement_echoue_ne_fait_pas_un_releve(self):
        r = Releves()
        r.mqtt({"type": "multiColorBox", "action": "autoUpdateInfo", "state": "done",
                "code": 500, "data": {"id": 0, "humidity": 12}})
        self.assertEqual(r.inventaire, "inventaire_inconnu")
        r.cloud(KOBRA, {"multi_color_box": []})
        self.assertEqual(r.inventaire, "kobra_sans_ace")
        r.mqtt({"type": "multiColorBox", "action": "autoUpdateInfo", "state": "done",
                "data": {"humidity": 12}})
        self.assertFalse(r.ace)

    def test_ne_date_pas_des_mesures_hors_ligne(self):
        r = Releves()
        r.cloud({**KOBRA, "device_status": 0}, DETAIL)
        self.assertEqual(r.machine["statut"]["valeur"], "hors_ligne")
        self.assertNotIn("buse_c", r.machine)
        self.assertFalse(r.ace[0]["mesures"])

    def test_l_historique_ne_confond_pas_grammes_prevus_et_bobines(self):
        couleurs_prevues = [
            {"paint_index": 0, "material_type": "PLA", "paint_color": [32, 63, 90], "filament_used": 20},
            {"paint_index": 1, "material_type": "PLA", "paint_color": [32, 63, 90], "filament_used": 15},
        ]
        for essai in ({"settings": {"supplies_usage": 12400},
                       "slice_param": {"paint_infos": couleurs_prevues}}, {}):
            with self.subTest(donnees_trancheur=bool(essai)):
                lignes = [{"printer_id": 21, "task_name": "Cube fictif", "print_status": 2,
                           "start_time": 1796070000, "end_time": 1796070900, **essai}]
                self.assertEqual(historique(lignes, 21), {
                    "suite": False,
                    "impressions": [{"nom": "Cube fictif", "etat": "terminee",
                                     "depart": "2026-11-30T20:20:00+00:00", "minutes": 15}],
                })

    def test_compte_ne_lit_pas_le_jeton_slicer(self):
        self.assertEqual(Compte().slicer_token(), "")


class Connexion(unittest.TestCase):
    @patch("lecteur.journal_mqtt")
    def test_silence_au_repos_et_pendant_une_impression(self, journal):
        suivi = Suivi(AsyncMock())
        suivi.etat = "disponible"
        suivi.mqtt_etat = "mqtt_connecte"
        suivi.abonnement_mqtt = 10
        suivi.releves.cloud(KOBRA, {})
        self.assertEqual(suivi.etat_flux_mqtt(310), "repos")
        suivi.releves.cloud({**KOBRA, "is_printing": 2}, {"project": {"id": 7, "print_status": 9}})
        self.assertEqual(suivi.etat_flux_mqtt(315), "attente")
        suivi.releves.cloud({**KOBRA, "is_printing": 2}, {})
        self.assertEqual(suivi.etat_flux_mqtt(320), "attente")
        suivi.recevoir_mqtt({"type": "fan", "data": {"autre": 33}}, 500)
        self.assertIsNone(suivi.dernier_mqtt)
        self.assertEqual(suivi.etat_flux_mqtt(615), "muet")
        self.assertEqual(suivi.etat_flux_mqtt(620), "muet")
        journal.assert_called_once_with("mqtt_telemetrie_perdue")
        suivi.recevoir_mqtt({"type": "tempature", "data": {"curr_nozzle_temp": 30}}, 621)
        self.assertEqual(suivi.etat_flux_mqtt(621), "actif")
        self.assertEqual(journal.call_args.args, ("mqtt_telemetrie_retablie",))
        self.assertEqual(suivi.etat_flux_mqtt(921), "muet")
        suivi.abonnement_mqtt = 922
        self.assertEqual(suivi.etat_flux_mqtt(922), "attente")
        suivi.etat = "echange_limite"
        self.assertEqual(suivi.etat_flux_mqtt(1224), "inconnu")
        suivi.etat = "disponible"
        suivi.releves.cloud({**KOBRA, "is_printing": 2}, {"project": {"pause": 1}})
        self.assertEqual(suivi.etat_flux_mqtt(1225), "pause")
        suivi.releves.cloud({**KOBRA, "device_status": 0}, {})
        self.assertEqual(suivi.etat_flux_mqtt(1226), "hors_ligne")


class Transport(unittest.IsolatedAsyncioTestCase):
    def test_negociation_tls_refusee_sans_detail_brut(self):
        client = ClientMqtt(CallbackAPIVersion.VERSION2)
        erreur = ssl.SSLError("fixture-certificat-prive")
        with patch("lecteur.mqtt.Client.reconnect", side_effect=erreur), patch("lecteur.journal_mqtt") as journal:
            with self.assertRaises(ssl.SSLError) as refus:
                client.reconnect()
            self.assertIs(refus.exception, erreur)
        journal.assert_called_once_with("mqtt_tls_refuse")

    def test_negociation_tls_classe_le_code_openssl(self):
        client = ClientMqtt(CallbackAPIVersion.VERSION2)
        for code, evenement in [(9, "mqtt_tls_pas_encore_valide"), (10, "mqtt_tls_expire"),
                                (20, "mqtt_tls_chaine"), (62, "mqtt_tls_nom"), (0, "mqtt_tls_refuse")]:
            erreur = ssl.SSLCertVerificationError("fixture-certificat-prive")
            erreur.verify_code = code
            with self.subTest(code=code), patch("lecteur.mqtt.Client.reconnect", side_effect=erreur), \
                    patch("lecteur.journal_mqtt") as journal:
                with self.assertRaises(ssl.SSLCertVerificationError):
                    client.reconnect()
                journal.assert_called_once_with(evenement)

    @patch("lecteur.journal_mqtt")
    async def test_certificats_absents_ou_invalides_avant_toute_connexion(self, journal):
        suivi = Suivi(AsyncMock())
        suivi.client = AsyncMock()
        suivi.etat = "disponible"
        for erreur, tls in [(FileNotFoundError("fixture-chemin-prive"), "absents"), (ssl.SSLError("fixture-cle-privee"), "invalides")]:
            with self.subTest(tls=tls), patch("lecteur.contexte_tls", side_effect=erreur), \
                    patch("lecteur.ClientMqtt") as paho:
                await suivi.connecter_mqtt(KOBRA)
                self.assertEqual(suivi.mqtt_etat, "mqtt_certificats_" + tls)
                self.assertEqual(suivi.etat_connexion(10), {
                    "certificats": tls, "compte": "session_obtenue", "flux": "indisponible",
                    "dernier_rapport_mqtt": None,
                })
                paho.assert_not_called()
        self.assertEqual([appel.args for appel in journal.call_args_list],
                         [("mqtt_materiel_absent",), ("mqtt_materiel_invalide",)])

    async def test_refus_du_broker_avant_toute_telemetrie(self):
        for reponse in ("connexion", "abonnement"):
            with self.subTest(reponse=reponse):
                suivi = Suivi(AsyncMock())
                suivi.client = Mock()
                suivi.client.anycubic_auth.get_mqtt_login_info.return_value = ("fixture-compte", "fixture-jeton")
                client = Mock()
                client.loop_start.return_value = 0
                refus = Mock(is_failure=True)
                with patch("lecteur.contexte_tls"), patch("lecteur.ClientMqtt", return_value=client), \
                        patch("lecteur.journal_mqtt") as journal:
                    await suivi.connecter_mqtt(KOBRA)
                    if reponse == "connexion":
                        client.on_connect(client, None, None, refus, None)
                    else:
                        client.on_subscribe(client, None, 1, [refus], None)
                    await asyncio.sleep(0)
                    await asyncio.sleep(0)
                    self.assertEqual(suivi.mqtt_etat, "mqtt_refuse")
                    self.assertIn(("mqtt_broker_refuse",), [appel.args for appel in journal.call_args_list])

    async def test_reception_qualifiee_et_demande_d_etat_explicite(self):
        # La lecture ne commande rien. La sonde explicite conserve le diagnostic et sa temporisation.
        suivi = Suivi(AsyncMock())
        suivi.client = Mock()
        suivi.client.anycubic_auth.get_mqtt_login_info.return_value = ("fixture-compte", "fixture-jeton")
        suivi.client._cloud_request_budget = AsyncMock()
        suivi.cible_en_ligne = Mock(return_value=21)
        suivi.entetes_pilotage = Mock(return_value={"XX-Token": "fixture-jeton"})
        client = Mock()
        client.loop_start.return_value = 0
        ok, refus = Mock(is_failure=False), Mock(is_failure=True)
        sonde = AsyncMock(return_value={"code": 1, "data": {"msgid": "fixture"}})
        with patch("lecteur.contexte_tls"), patch("lecteur.ClientMqtt", return_value=client), \
                patch("lecteur.transmettre_sonde", sonde), patch("lecteur.journal_mqtt") as journal:
            await suivi.connecter_mqtt(KOBRA)
            client.on_subscribe(client, None, 1, [ok, refus], None)
            for _ in range(4):
                await asyncio.sleep(0)
            self.assertEqual(suivi.mqtt_etat, "mqtt_connecte")
            sonde.assert_not_awaited()
            suivi.selection = "a" * 32
            self.assertTrue(await suivi.sonder_appareil(suivi.selection))
            sonde.assert_awaited_once_with({"XX-Token": "fixture-jeton"}, 21)
            ancien = Mock(retain=True, payload=json.dumps({"type": "tempature", "timestamp": 946684800000,
                                                            "data": {"curr_nozzle_temp": 200}}).encode())
            client.on_message(client, None, ancien)
            client.on_message(client, None, Mock(retain=False, payload=b"{illisible"))
            await asyncio.sleep(0)
            self.assertIsNone(suivi.dernier_mqtt)
            suivi.etat_flux_mqtt(suivi.abonnement_mqtt + 91)
            frais = Mock(retain=False, payload=json.dumps({"type": "tempature",
                                                          "data": {"curr_nozzle_temp": 201}}).encode())
            client.on_message(client, None, frais)
            await asyncio.sleep(0)
            self.assertIsNotNone(suivi.dernier_mqtt)
            # Une seconde ouverture ne renvoie pas de demande d’état avant dix minutes.
            client.on_subscribe(client, None, 2, [ok], None)
            await asyncio.sleep(0)
            self.assertTrue(await suivi.sonder_appareil(suivi.selection))
            sonde.assert_awaited_once()
        self.assertEqual([appel.args[0] for appel in journal.call_args_list if appel.args[0] != "mqtt_materiel_charge"], [
            "mqtt_connecte", "mqtt_abonnement_partiel", "mqtt_sonde_envoyee", "mqtt_premier_message",
            "mqtt_messages_ecartes", "mqtt_premier_releve", "mqtt_connecte"])

    async def test_historique_filtre_sur_la_selection_et_cache_par_page(self):
        suivi = Suivi(AsyncMock())
        suivi.selection = "a" * 32
        suivi.cible = (21, "cle-privee-fictive")
        suivi.etat = "disponible"
        suivi.client = AsyncMock()
        suivi.client.revision = 0
        suivi.client.lire.side_effect = [[
            {"printer_id": "21", "task_name": "Cube", "print_status": "2",
             "start_time": 1796070000, "end_time": 1796070900, "print_time": 9, "task_id": 25},
            {"printer_id": 33, "task_name": "Autre machine"},
        ], []]
        self.assertEqual(await suivi.lire_historique("b" * 32, 1), {"etat": "selection_indisponible"})
        premier = await suivi.lire_historique(suivi.selection, 1)
        reference = premier["impressions"][0]["reference"]
        self.assertRegex(reference, r"^[a-f0-9]{32}$")
        self.assertEqual(premier, {"etat": "disponible", "suite": False, "impressions": [
            {"nom": "Cube", "etat": "terminee", "depart": "2026-11-30T20:20:00+00:00", "minutes": 15,
             "reference": reference},
        ]})
        self.assertEqual(await suivi.lire_historique(suivi.selection, 1), premier)
        suivi.client.lire.assert_awaited_once_with(API_ENDPOINT.print_history,
                                                  query={"printer_id": 21, "page": 1, "limit": 20})
        self.assertEqual((await suivi.lire_historique(suivi.selection, 2))["impressions"], [])
        await suivi.reinitialiser_session()
        self.assertFalse(suivi.pages_impressions)

    def compte_fictif(self):
        compte = AsyncMock(spec=Compte)
        compte.identifiants_disponibles.return_value = True
        compte.credentials = Path("/dossier-fictif/compte")
        compte.token.return_value = "jeton-fictif"
        return compte

    async def test_compte_relu_sans_profil_ne_tente_pas_le_cloud(self):
        suivi = Suivi(AsyncMock())
        suivi.compte = self.compte_fictif()
        with patch("lecteur.PROFIL", "materiel_client_absent"), patch.object(suivi, "lecture_cloud") as cloud:
            etat = await suivi.actualiser()
        cloud.assert_not_awaited()
        self.assertTrue(etat["compte_associe"])
        self.assertEqual(etat["etat"], "materiel_client_absent")
        self.assertEqual(etat["connexion"], {"certificats": "non_verifies", "compte": "non_verifie",
                                             "flux": "indisponible", "dernier_rapport_mqtt": None})
        self.assertIsNone(etat["imprimante"])
        self.assertFalse(etat["camera_disponible"])
        self.assertEqual(etat["ace"]["boitiers"], [])

    async def test_dialogue_fictif_et_refus_archivable(self):
        suivi = Suivi(AsyncMock())
        suivi.compte = self.compte_fictif()
        suivi.connecter_mqtt = AsyncMock()
        faux_client = AsyncMock()
        faux_client.lire.side_effect = [[KOBRA], DETAIL]
        with patch("lecteur.PROFIL", "profil_disponible"), patch("lecteur.Client", return_value=faux_client):
            premier = await suivi.actualiser()
            self.assertEqual([appel.args[0] for appel in faux_client.lire.await_args_list],
                             [API_ENDPOINT.printer_get_printers, API_ENDPOINT.printer_info])
            self.assertEqual(premier["etat"], "disponible")
            self.assertTrue(premier["compte_associe"])
            self.assertEqual(premier["connexion"]["compte"], "session_obtenue")
            self.assertEqual(len(premier["ace"]["boitiers"]), 1)
            self.assertNotIn("fictive", json.dumps(premier))
            self.assertNotIn("jeton", json.dumps(premier))
            suivi.prochaine = 0
            faux_client.lire.side_effect = AnycubicHTTPUnauthorized()
            refus = await suivi.actualiser()
            self.assertEqual(refus["etat"], "session_refusee")
            await suivi.actualiser()
            self.assertEqual(faux_client.lire.await_count, 3)

    async def test_identite_du_detail_et_absence_kobra(self):
        suivi = Suivi(AsyncMock())
        suivi.compte = self.compte_fictif()
        suivi.connecter_mqtt = AsyncMock()
        client = AsyncMock()
        client.lire.side_effect = [[KOBRA], {**DETAIL, "id": 99}, []]
        with patch("lecteur.PROFIL", "profil_disponible"), patch("lecteur.Client", return_value=client):
            data = await suivi.actualiser()
            self.assertEqual(data["etat"], "detail_indisponible")
            self.assertNotIn("buse_c", data["machine"])
            self.assertFalse(data["ace"]["boitiers"])
            suivi.prochaine = 0
            self.assertEqual((await suivi.actualiser())["etat"], "kobra_introuvable")

    async def test_changement_explicitement_demande_mais_pas_pendant_un_renouvellement(self):
        def jeton(sujet):
            contenu = {"sub": sujet, "iss": UC, "exp": time.time() + 3600, "tokenType": "access-token"}
            corps = base64.urlsafe_b64encode(json.dumps(contenu).encode()).decode().rstrip("=")
            return "fictif." + corps + ".fictif"

        with tempfile.TemporaryDirectory() as dossier:
            racine = Path(dossier)
            compte = Compte(racine / "compte", racine / "session", racine / "slicer")
            premier = {"access_token": jeton("ancien")}
            nouveau = {"access_token": jeton("nouveau")}
            compte.save(premier)
            with self.assertRaises(RuntimeError):
                compte.save(nouveau)
            compte._login_result = AsyncMock(return_value=nouveau)
            await compte.configure(None, "nouveau@example.invalid", "fictif")
            self.assertEqual(compte.state["access_token"], nouveau["access_token"])
            self.assertEqual(compte.credentials.stat().st_mode & 0o777, 0o600)

    async def test_le_client_refuse_les_ordres(self):
        client = Client(None, None)
        with self.assertRaises(ValueError):
            await client._fetch_api_resp(API_ENDPOINT.send_order)


    async def test_51000_archive_le_releve_et_se_distingue_du_catalogue_vide(self):
        suivi = Suivi(AsyncMock())
        suivi.compte = self.compte_fictif()
        suivi.connecter_mqtt = AsyncMock()
        client = Client(None, None)
        with patch("lecteur.PROFIL", "profil_disponible"), patch("lecteur.Client", return_value=client), \
                patch.object(client, "_get_user_token_with_access_token", new_callable=AsyncMock), \
                patch.object(client, "get_user_info", new_callable=AsyncMock), \
                patch.object(client, "_fetch_api_resp", side_effect=[
                    {"code": 1, "data": [KOBRA]}, {"code": 1, "data": DETAIL},
                    {"code": 51000, "data": []}, {"code": "51000", "data": None}, {"code": 1, "data": []},
                ]):
            premier = await suivi.actualiser()
            self.assertEqual(premier["etat"], "disponible")
            buse = premier["machine"]["buse_c"]
            for _ in range(2):
                suivi.prochaine = 0
                refus = await suivi.actualiser()
                self.assertEqual(refus["etat"], "catalogue_refuse_51000")
                self.assertEqual(refus["machine"]["buse_c"], buse)
                self.assertEqual(suivi.cible[0], KOBRA["id"])
            suivi.prochaine = 0
            vide = await suivi.actualiser()
            self.assertEqual(vide["etat"], "kobra_introuvable")
            self.assertFalse(vide["machine"])

    async def test_premiere_association_ouvre_et_reutilise_la_session_http(self):
        def jeton():
            contenu = {"sub": "fictif", "iss": UC, "exp": time.time() + 3600, "tokenType": "access-token"}
            corps = base64.urlsafe_b64encode(json.dumps(contenu).encode()).decode().rstrip("=")
            return "fictif." + corps + ".fictif"

        with tempfile.TemporaryDirectory() as dossier:
            racine = Path(dossier)
            compte = Compte(racine / "compte", racine / "session", racine / "slicer")
            client_cloud = AsyncMock()
            client_cloud.lire.side_effect = [[], [KOBRA], DETAIL]

            async def authentifier(session, _):
                self.assertFalse(session.closed)
                self.assertFalse(compte.credentials.exists())
                return {"access_token": jeton()}

            with patch("lecteur.PROFIL", "profil_disponible"), patch("lecteur.Compte", return_value=compte), \
                    patch("lecteur.Client", return_value=client_cloud) as nouveau_client, \
                    patch.object(Suivi, "connecter_mqtt", new_callable=AsyncMock), \
                    patch.object(compte, "_login_result", side_effect=authentifier) as login:
                async with TestClient(TestServer(await application())) as http:
                    reponse = await http.post("/compte", json={"email": "test@example.invalid", "password": "fictif"})
                    self.assertEqual(reponse.status, 200)
                    self.assertEqual(await reponse.json(), {"ok": True})
                    avant = compte.credentials.read_bytes(), compte.path.read_bytes()
                    self.assertEqual(compte.credentials.stat().st_mode & 0o777, 0o600)
                    self.assertEqual(compte.path.stat().st_mode & 0o777, 0o600)
                    lecture = await http.get("/etat")
                    self.assertEqual((await lecture.json())["etat"], "kobra_introuvable")
                    self.assertIs(login.await_args.args[0], nouveau_client.call_args.args[0])
                    compte.manual_attempt = None
                    login.side_effect = AccountLoginRejected("Refus fictif")
                    refus = await http.post("/compte", json={"email": "autre@example.invalid", "password": "fictif"})
                    self.assertEqual(refus.status, 422)
                    self.assertEqual(await refus.json(), {"ok": False})
                    self.assertEqual((compte.credentials.read_bytes(), compte.path.read_bytes()), avant)
                    self.assertEqual(racine.stat().st_mode & 0o777, 0o700)
                    compte.manual_attempt = None
                    login.side_effect = None
                    login.return_value = {"access_token": jeton()}
                    with patch.object(compte, "_ecrire_identifiants", side_effect=OSError("Erreur fictive")):
                        echec = await http.post("/compte", json={
                            "email": "autre@example.invalid", "password": "autre-fictif"})
                    self.assertEqual(echec.status, 422)
                    self.assertEqual((compte.credentials.read_bytes(), compte.path.read_bytes()), avant)

    async def test_reconnexion_independante_du_catalogue_et_de_lancienne_cle(self):
        suivi = Suivi(AsyncMock())
        suivi.compte = self.compte_fictif()
        suivi.etat = "kobra_introuvable"
        suivi.prochaine = time.monotonic() + 300
        with patch("lecteur.PROFIL", "profil_disponible"), patch("lecteur.Suivi", return_value=suivi):
            async with TestClient(TestServer(await application())) as http:
                for headers in ({}, {"X-Printer-Key": "cle-fictive-obsolete"}):
                    reponse = await http.post("/reconnexion", headers=headers)
                    self.assertEqual(reponse.status, 200)
                    self.assertEqual(await reponse.json(), {"ok": True})
                self.assertEqual(suivi.compte.reconnect.await_count, 2)
                self.assertEqual(suivi.prochaine, 0)
                self.assertIsNone(suivi.client)
                self.assertEqual((await http.post("/chauffage")).status, 404)

    async def test_selection_issue_du_catalogue_et_mesures_isolees(self):
        suivi = Suivi(AsyncMock())
        suivi.compte = self.compte_fictif()
        suivi.connecter_mqtt = AsyncMock()
        autre = {**KOBRA, "id": 29, "key": "cle-fictive-autre"}
        client = AsyncMock()
        client.lire.side_effect = [[autre, KOBRA], [KOBRA, autre], DETAIL,
                                   [autre, KOBRA], {**DETAIL, "id": 29, "parameter": {}}]
        with patch("lecteur.PROFIL", "profil_disponible"), patch("lecteur.Client", return_value=client), \
                patch("suivi_catalogue.date", return_value=INSTANT), patch("lecteur.Suivi", return_value=suivi):
            async with TestClient(TestServer(await application())) as http:
                init = await (await http.get("/etat")).json()
                self.assertEqual(init["etat"], "kobra_ambigue")
                refs = [item["id"] for item in init["imprimantes"]]
                self.assertEqual(len(refs), 2)
                self.assertNotIn("cle-fictive", json.dumps(init))
                self.assertEqual(init["derniere_actualisation"], INSTANT)
                self.assertEqual((await http.post("/imprimante", json={"id": "0" * 32})).status, 422)
                self.assertEqual((await http.post("/imprimante", json={"id": refs[0]})).status, 200)
                premier = await (await http.get("/etat")).json()
                self.assertEqual(premier["imprimante"], refs[0])
                self.assertIn("buse_c", premier["machine"])
                self.assertEqual((await http.post("/imprimante", json={"id": refs[1]})).status, 200)
                deuxieme = await (await http.get("/etat")).json()
                self.assertEqual(deuxieme["imprimante"], refs[1])
                self.assertNotIn("buse_c", deuxieme["machine"])
                ids = [appel.kwargs["query"]["id"] for appel in client.lire.await_args_list if "query" in appel.kwargs]
                self.assertEqual(ids, ["21", "29"])


class Profil(unittest.TestCase):
    def test_profil_externe_absent_illisible_ou_valide_et_contexte_mqtt(self):
        with tempfile.TemporaryDirectory() as dossier:
            racine = Path(dossier)
            profil = racine / "externe.json"
            mqtt = racine / "mqtt"
            valeurs = (
                (None, "materiel_client_absent"),
                ("{", "profil_invalide"),
                ('{"app_secret":"fictif"}', "profil_disponible"),
            )
            for contenu, attendu in valeurs:
                if contenu is not None:
                    profil.write_text(contenu)
                env = {**os.environ, "ATELIER3D_DONNEES": str(racine / "volume"),
                       "ANYCUBIC_CLIENT_FILE": str(profil), "ANYCUBIC_MQTT_DIR": str(mqtt)}
                env.pop("ANYCUBIC_APP_SECRET", None)
                res = subprocess.check_output([sys.executable, "-B", "-c",
                    "import os, lecteur;"
                    "from anycubic_cloud_api.const.const import AC_KNOWN_SEC;"
                    "assert AC_KNOWN_SEC == ('fictif' if lecteur.PROFIL == 'profil_disponible' else '');"
                    "assert 'ANYCUBIC_APP_SECRET' not in os.environ;"
                    "assert os.environ['ANYCUBIC_MQTT_DIR'] == os.environ['ATTENDU_MQTT'];"
                    "print(lecteur.PROFIL)"], env={**env, "ATTENDU_MQTT": str(mqtt)}, text=True)
                self.assertEqual(res.strip(), attendu)
                self.assertFalse((racine / "volume").exists())
