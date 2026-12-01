import unittest

from releves import Releves


class EtatImpression(unittest.TestCase):
    def test_preparation_arret_et_rapports_attribues_au_projet(self):
        temps = "2026-11-30T16:00:00.000Z"
        releves = Releves(lambda: temps)
        entree = {"device_status": 1, "is_printing": 2}

        def cloud(projet, **details):
            releves.cloud(entree, {"project": projet, **details})

        def mqtt(action, etat, projet, **donnees):
            releves.mqtt({"type": "print", "action": action, "state": etat,
                          "data": {"taskid": projet, **donnees}})

        def etat():
            return releves.machine["statut"]["valeur"]

        cloud({"id": 7, "print_status": "4", "progress": 15})
        self.assertIn("progression_pct", releves.machine)
        self.assertEqual(etat(), "telechargement")
        mqtt("start", "auto_leveling", "7")
        self.assertEqual(etat(), "nivellement")
        temps = "2026-11-30T16:00:10.000Z"
        releves.cloud(entree, {})
        cloud({"id": 7, "print_status": 6})
        self.assertEqual(etat(), "nivellement")
        mqtt("start", "printing", 7)
        self.assertEqual(etat(), "en_cours")
        mqtt("pause", "paused", 7)
        self.assertEqual(etat(), "en_pause")
        mqtt("resume", "resumed", 7)
        self.assertEqual(etat(), "en_cours")
        mqtt("stop", "stopping", 7)
        self.assertEqual(etat(), "arret_en_cours")
        mqtt("stop", "stoped", 8)
        self.assertEqual(etat(), "arret_en_cours")
        mqtt("stop", "stoped", 7)
        self.assertEqual(etat(), "arretee")
        self.assertNotIn("progression_pct", releves.machine)
        mqtt("update", "updated", 7, progress=80)
        self.assertEqual(etat(), "arretee")
        self.assertNotIn("progression_pct", releves.machine)
        cloud({"id": 7, "print_status": 1, "progress": 81})
        self.assertEqual(etat(), "arretee")
        self.assertNotIn("progression_pct", releves.machine)
        self.assertEqual(releves.machine["statut"]["source"], "cloud_mqtt")
        cloud({"id": 8, "print_status": 5})
        self.assertEqual(etat(), "verification")
        cloud({}, device_status=0)
        self.assertEqual(etat(), "hors_ligne")
        mqtt("start", "printing", 8)
        self.assertEqual(etat(), "hors_ligne")

    def test_rapport_inconnu_et_pause_http(self):
        releves = Releves()
        entree = {"device_status": 1, "is_printing": 2}
        releves.cloud(entree, {"project": {"id": 7, "print_status": 88}})
        self.assertEqual(releves.machine["statut"]["valeur"], "en_cours")
        releves.cloud(entree, {"project": {"id": 7, "print_status": 1, "pause": 1}})
        self.assertEqual(releves.machine["statut"]["valeur"], "en_pause")

    def test_un_etat_terminal_retire_aussi_les_couches_et_le_temps_restant(self):
        releves = Releves()
        entree = {"device_status": 1, "is_printing": 2}
        projet = {"id": 7, "print_status": 1, "progress": 90, "remain_time": 10,
                  "settings": {"curr_layer": 18, "total_layers": 20}}
        releves.cloud(entree, {"project": projet})
        self.assertIn("couche_actuelle", releves.machine)
        releves.cloud(entree, {"project": {**projet, "print_status": 3}})
        self.assertEqual(releves.machine["statut"]["valeur"], "arretee")
        for mesure in ("progression_pct", "temps_restant_min", "couche_actuelle", "couches_total"):
            self.assertNotIn(mesure, releves.machine)
