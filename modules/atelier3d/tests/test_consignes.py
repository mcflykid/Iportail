import unittest

from consignes import (analyser, enveloppe_eclairage, limites_vitesse, enveloppe_impression, enveloppe_repos, famille, limites_eclairage,
                       limites_impression, limites_repos, limites_ventilation)
from releves import Releves


class Consignes(unittest.TestCase):
    def test_limites_repos_annoncees_uniquement(self):
        self.assertEqual(limites_repos({}), {})
        for brut in ("pas du json", "[1,2]", '{"nozzle_temp_limit":[0,321]}',
                     '{"nozzle_temp_limit":[10,5]}', '{"nozzle_temp_limit":[true,200]}',
                     {"nozzle_temp_limit": "200"}):
            self.assertEqual(limites_repos({"free_temp_limit": brut}), {})
        self.assertEqual(limites_repos({"free_temp_limit": '{"nozzle_temp_limit":[0,320],'
                                                          '"hotbed_temp_limit":[30,120]}'}),
                         {"target_nozzle_temp": [0, 320], "target_hotbed_temp": [30, 120]})

    def test_limites_impression_lisent_les_reglages_du_projet(self):
        self.assertEqual(limites_impression({}), {})
        projet = {"settings": '{"temp_min_nozzle":180,"temp_max_nozzle":275,'
                              '"temp_min_hotbed":40,"temp_max_hotbed":100}'}
        self.assertEqual(limites_impression(projet),
                         {"target_nozzle_temp": [180, 275], "target_hotbed_temp": [40, 100]})
        self.assertEqual(limites_impression({"temp_min_nozzle": 0, "temp_max_nozzle": 320}),
                         {"target_nozzle_temp": [0, 320]})

    def test_zero_inconnu_et_rejet_sont_distincts(self):
        limites = {"target_nozzle_temp": [180, 320], "target_hotbed_temp": [0, 120]}
        self.assertEqual(analyser("buse", 220, limites), "valide")
        self.assertEqual(analyser("plateau", 0, limites), "valide")
        self.assertEqual(analyser("buse", 0, limites), "rejet")
        self.assertEqual(analyser("buse", 321, limites), "rejet")
        self.assertEqual(analyser("buse", 220, {}), "inconnu")
        self.assertEqual(analyser("buse", True, limites), "rejet")
        self.assertEqual(analyser("inconnu", 220, limites), "rejet")
        self.assertEqual(analyser("buse", 220, {"target_nozzle_temp": [0, 321]}), "inconnu")

    def test_enveloppes_fermees(self):
        self.assertEqual(enveloppe_repos(12, "buse", 220),
                         {"order_id": "1216", "printer_id": 12,
                          "data": {"type": 0, "target_nozzle_temp": 220, "target_hotbed_temp": 0}})
        self.assertEqual(enveloppe_repos(12, "plateau", 60),
                         {"order_id": "1216", "printer_id": 12,
                          "data": {"type": 1, "target_nozzle_temp": 0, "target_hotbed_temp": 60}})
        self.assertEqual(enveloppe_impression(12, 34, "buse", 0),
                         {"order_id": 6, "printer_id": 12, "project_id": 34,
                          "data": {"settings": {"target_nozzle_temp": 0}}})
        for enveloppe, arguments in (
            (enveloppe_repos, (True, "buse", 220)), (enveloppe_repos, (12, "autre", 220)),
            (enveloppe_repos, (12, "buse", "220")), (enveloppe_impression, (12, 0, "buse", 220)),
            (enveloppe_impression, (12, 34, "buse", True)),
        ):
            with self.subTest(arguments=arguments), self.assertRaises(ValueError):
                enveloppe(*arguments)

    def test_ventilation_vise_les_seuls_ventilateurs_declares(self):
        self.assertEqual(famille("buse"), "chauffe")
        self.assertEqual(famille("caisson"), "ventilation")
        self.assertIsNone(famille("autre"))
        # Au repos : échelle 0–100 du client Slicer, seulement pour un ventilateur relevé par la machine.
        self.assertEqual(limites_ventilation(None, {"fan_speed_pct"}), {"fan_speed_pct": [0, 100]})
        self.assertEqual(limites_ventilation(None, set()), {})
        # En impression : paire annoncée par le projet, sinon 0–100 ; une paire invalide n’élargit rien.
        projet = {"fan_limit": [20, 80], "aux_fan_limit": [0, 101], "box_fan_limit": "0-100"}
        self.assertEqual(limites_ventilation(projet, {"fan_speed_pct", "aux_fan_speed_pct", "box_fan_level"}),
                         {"fan_speed_pct": [20, 80], "aux_fan_speed_pct": [0, 100], "box_fan_level": [0, 100]})
        limites = limites_ventilation(projet, {"fan_speed_pct"})
        self.assertEqual(analyser("piece", 20, limites), "valide")
        self.assertEqual(analyser("piece", 81, limites), "rejet")
        self.assertEqual(analyser("caisson", 50, limites), "inconnu")

    def test_enveloppes_de_ventilation(self):
        self.assertEqual(enveloppe_repos(12, "piece", 40),
                         {"order_id": "1221", "printer_id": 12, "data": {"fan_speed_pct": 40}})
        self.assertEqual(enveloppe_impression(12, 34, "caisson", 0),
                         {"order_id": 6, "printer_id": 12, "project_id": 34, "data": {"settings": {"box_fan_level": 0}}})
        with self.assertRaises(ValueError):
            enveloppe_repos(12, "auxiliaire", 1.5)


    def test_eclairage_sur_le_seul_canal_qualifie(self):
        self.assertEqual(famille("lumiere"), "eclairage")
        limites = limites_eclairage()
        self.assertEqual(limites, {"light_status": [0, 1]})
        self.assertEqual(analyser("lumiere", 1, limites), "valide")
        self.assertEqual(analyser("lumiere", 0, limites), "valide")
        self.assertEqual(analyser("lumiere", 2, limites), "rejet")
        self.assertEqual(analyser("lumiere", True, limites), "rejet")
        # Canal 2 de la Kobra S1 : aucun autre canal n’est jamais visé, au repos comme en impression.
        self.assertEqual(enveloppe_eclairage(12, 1),
                         {"order_id": 1233, "printer_id": 12, "project_id": 0,
                          "data": {"type": 2, "status": 1, "brightness": 100}})
        self.assertEqual(enveloppe_eclairage(12, 0)["data"], {"type": 2, "status": 0, "brightness": 0})
        for arguments in ((12, 2), (12, True), (True, 1), (0, 1), (12, "1")):
            with self.subTest(arguments=arguments), self.assertRaises(ValueError):
                enveloppe_eclairage(*arguments)
        # Les enveloppes de chauffe et de ventilation refusent la cible d’éclairage.
        for enveloppe, arguments in ((enveloppe_repos, (12, "lumiere", 1)), (enveloppe_impression, (12, 34, "lumiere", 1))):
            with self.subTest(enveloppe=enveloppe), self.assertRaises(ValueError):
                enveloppe(*arguments)

    def test_releve_mqtt_de_l_eclairage(self):
        releves = Releves(horloge=lambda: "2026-12-02T10:00:00+00:00")
        releves.mqtt({"type": "light", "action": "query", "state": "done", "data": {"type": 2, "status": 1}})
        self.assertEqual(releves.machine["eclairage"]["valeur"], "allume")
        self.assertEqual(releves.machine["eclairage"]["source"], "cloud_mqtt")
        releves.mqtt({"type": "light", "action": "control", "state": "done", "data": {"light": "0"}})
        self.assertEqual(releves.machine["eclairage"]["valeur"], "eteint")
        # Échec, autre canal, valeur hors contrat ou code d’erreur : l’état connu ne change pas.
        for rapport in ({"type": "light", "action": "control", "state": "failed", "data": {"status": 1}},
                        {"type": "light", "action": "query", "state": "done", "data": {"type": 1, "status": 1}},
                        {"type": "light", "action": "query", "state": "done", "data": {"status": 2}},
                        {"type": "light", "action": "query", "state": "done", "data": {"status": True}},
                        {"type": "light", "action": "query", "state": "done", "code": 500, "data": {"status": 1}},
                        {"type": "light", "action": "autre", "state": "done", "data": {"status": 1}}):
            with self.subTest(rapport=rapport):
                releves.mqtt(rapport)
                self.assertEqual(releves.machine["eclairage"]["valeur"], "eteint")
        self.assertEqual(releves.public()["limites_eclairage"],
                         {"repos": {"light_status": [0, 1]}, "impression": {"light_status": [0, 1]}})

    def test_vitesse_limitee_aux_modes_annonces_par_le_projet(self):
        self.assertEqual(famille("mode"), "vitesse")
        projet = {"settings": '{"available_print_speed_modes":[{"print_speed_mode":0,"title":"Quiet"},'
                              '{"print_speed_mode":"1","title":"Standard"},{"print_speed_mode":2,"title":"Sport"},'
                              '{"print_speed_mode":3,"title":"Ludicrous"}]}'}
        limites = limites_vitesse(projet)
        self.assertEqual(limites, {"print_speed_mode": [0, 1, 2]})
        self.assertEqual(analyser("mode", 2, limites), "valide")
        self.assertEqual(analyser("mode", 3, limites), "rejet")
        self.assertEqual(analyser("mode", True, limites), "rejet")
        # Sans modes annoncés (ou au repos), la limite reste inconnue : aucun mode n’est inventé.
        self.assertEqual(limites_vitesse({}), {})
        self.assertEqual(analyser("mode", 1, {}), "inconnu")
        self.assertEqual(analyser("mode", 1, {"print_speed_mode": [0, 1, 1]}), "inconnu")
        self.assertEqual(analyser("mode", 1, {"print_speed_mode": "0,1"}), "inconnu")
        self.assertEqual(enveloppe_impression(12, 34, "mode", 2),
                         {"order_id": 6, "printer_id": 12, "project_id": 34, "data": {"settings": {"print_speed_mode": 2}}})
        # Pas d’ordre de vitesse au repos.
        with self.assertRaises(ValueError):
            enveloppe_repos(12, "mode", 1)

    def test_projection_des_modes_de_vitesse(self):
        releves = Releves(horloge=lambda: "2026-12-02T10:00:00+00:00")
        self.assertEqual(releves.public()["limites_vitesse"], {"repos": {}, "impression": {}})
        self.assertEqual(releves.public()["modes_vitesse"], [])
        releves.libelles_vitesse = {2: "Sport", 0: "Silencieux"}
        public = releves.public()
        self.assertEqual(public["limites_vitesse"], {"repos": {}, "impression": {"print_speed_mode": [0, 2]}})
        self.assertEqual(public["modes_vitesse"], [{"valeur": 0, "libelle": "Silencieux"}, {"valeur": 2, "libelle": "Sport"}])
