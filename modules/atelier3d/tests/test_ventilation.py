import unittest

from releves import Releves


class Ventilation(unittest.TestCase):
    def test_canaux_independants_et_releve_recent(self):
        heure = "2026-11-30T16:00:00.000Z"
        releves = Releves(lambda: heure)
        entree = {"device_status": 1, "is_printing": 1}
        releves.mqtt({"type": "fan", "action": "auto", "state": "done",
                      "data": {"fan_speed_pct": 0, "box_fan_level": 3}})
        heure = "2026-11-30T16:00:10.000Z"
        releves.cloud(entree, {"parameter": {"fan_speed_pct": 50, "aux_fan_speed_pct": 60}})
        self.assertEqual(releves.machine["ventilateur_piece_pct"]["valeur"], 0)
        self.assertEqual(releves.machine["ventilateur_auxiliaire_pct"]["valeur"], 60)
        self.assertEqual(releves.machine["ventilateur_caisson_pct"]["valeur"], 3)
        releves.mqtt({"type": "fan", "code": 500, "data": {"box_fan_level": 80}})
        releves.mqtt({"type": "fan", "data": {"fan_speed_pct": True, "box_fan_level": 101}})
        self.assertEqual(releves.machine["ventilateur_piece_pct"]["valeur"], 0)
        self.assertEqual(releves.machine["ventilateur_caisson_pct"]["valeur"], 3)

    def test_vitesse_de_la_tache_et_reglage_du_fichier(self):
        releves = Releves(lambda: "2026-11-30T16:00:00.000Z")
        entree = {"device_status": 1, "is_printing": 2}

        def cloud(projet, **details):
            releves.cloud(entree, {"project": projet, **details})

        def mqtt(projet, **reglages):
            releves.mqtt({"type": "print", "action": "update", "state": "done",
                          "data": {"taskid": projet, "settings": reglages}})

        cloud({"id": 7, "settings": '{"settings":{"print_speed_pct":100,"print_speed_mode":1,"fan_speed_pct":30}}',
               "available_print_speed_modes": [{"print_speed_mode": 1, "title": "Standard"},
                                               {"print_speed_mode": 2, "title": "Quiet"}]})
        self.assertEqual(releves.machine["vitesse_pct"]["valeur"], 100)
        self.assertEqual(releves.machine["vitesse_pct"]["source"], "projet_cloud")
        self.assertEqual(releves.public()["machine"]["mode_vitesse_libelle"]["valeur"], "Standard")
        mqtt(7, print_speed_pct=76, print_speed_mode=2)
        mqtt(8, print_speed_pct=99, fan_speed_pct=99)
        cloud({"id": 7, "print_speed_pct": 100})
        self.assertEqual(releves.machine["vitesse_pct"]["valeur"], 76)
        self.assertEqual(releves.machine["mode_vitesse"]["valeur"], 2)
        self.assertEqual(releves.public()["machine"]["mode_vitesse_libelle"]["valeur"], "Silencieux")
        mqtt(7, print_speed_mode=5)
        self.assertNotIn("mode_vitesse_libelle", releves.public()["machine"])
        self.assertEqual(releves.machine["vitesse_pct"]["source"], "cloud_mqtt")
        self.assertEqual(releves.machine["ventilateur_piece_pct"]["valeur"], 30)
        self.assertEqual(releves.machine["ventilateur_piece_pct"]["source"], "projet_cloud")
        releves.mqtt({"type": "print", "action": "stop", "state": "stoped", "data": {"taskid": 7}})
        cloud({"id": 7, "print_speed_pct": 100})
        self.assertNotIn("vitesse_pct", releves.machine)
        self.assertNotIn("ventilateur_piece_pct", releves.machine)
        cloud({"id": 8})
        self.assertNotIn("vitesse_pct", releves.machine)
        self.assertNotIn("mode_vitesse", releves.machine)
