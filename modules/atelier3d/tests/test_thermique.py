import unittest

from releves import Releves


class Thermique(unittest.TestCase):
    def test_mesures_et_consignes_avec_releves_partiels(self):
        heure = "2026-11-30T16:00:02.000Z"
        releves = Releves(lambda: heure)
        entree = {"device_status": 1, "is_printing": 1}
        releves.cloud(entree, {"parameter": {"curr_nozzle_temp": 182, "curr_hotbed_temp": 40,
                                             "target_nozzle_temp": 200, "target_hotbed_temp": 0}})
        heure = "2026-11-30T16:01:00.000Z"
        releves.mqtt({"type": "tempature", "data": {"curr_nozzle_temp": 186}})
        heure = "2026-11-30T16:04:00.000Z"
        releves.mqtt({"type": "tempature", "data": {"curr_nozzle_temp": 190, "target_nozzle_temp": 0}})
        periode = releves.public()["temperatures_recentes"]
        self.assertEqual(len(periode), 3)
        self.assertEqual(periode[0][1:], [182, 40, 200, 0])
        self.assertEqual(periode[1][1:], [186, None, None, None])
        self.assertEqual(periode[2][1:], [190, None, 0, None])
        self.assertEqual(periode[2][0] - periode[1][0], 180)
        self.assertEqual(releves.machine["consigne_buse_c"]["valeur"], 0)

    def test_releve_ancien_deconnecte_et_source_invalide(self):
        heure = "2026-11-30T16:00:01.000Z"
        releves = Releves(lambda: heure)
        releves.mqtt({"type": "tempature", "data": {"curr_nozzle_temp": 28, "target_nozzle_temp": 180}})
        heure = "2026-11-30T16:00:10.000Z"
        releves.cloud({"device_status": 0}, {"parameter": {"curr_nozzle_temp": 300, "target_nozzle_temp": 400}})
        releves.mqtt({"type": "tempature", "code": 500, "data": {"curr_nozzle_temp": 300}})
        self.assertEqual(releves.public()["temperatures_recentes"][0][1:], [28, None, 180, None])
        heure = "2026-11-30T18:01:00.000Z"
        self.assertEqual(releves.public()["temperatures_recentes"], [])
