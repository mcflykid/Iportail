import unittest

from consignes import (analyser, enveloppe_impression, enveloppe_repos, limites_impression, limites_repos)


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
