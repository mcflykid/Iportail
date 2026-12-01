import unittest
from datetime import datetime, timedelta, timezone

from alertes_thermiques import AlertesThermiques
from releves import Releves

DEPART = datetime(2026, 12, 1, tzinfo=timezone.utc)


def instant(secondes):
    return (DEPART + timedelta(seconds=secondes)).isoformat(timespec="milliseconds").replace("+00:00", "Z")


def rapport(buse=None, consigne_buse=None, plateau=None, consigne_plateau=None):
    valeurs = {"curr_nozzle_temp": buse, "target_nozzle_temp": consigne_buse,
               "curr_hotbed_temp": plateau, "target_hotbed_temp": consigne_plateau}
    return {k: v for k, v in valeurs.items() if v is not None}


class Thermique(unittest.TestCase):
    def setUp(self):
        self.alertes = AlertesThermiques()

    def lire(self, t, **mesures):
        horodatage = instant(t)
        self.alertes.observer(rapport(**mesures), "cloud_mqtt", horodatage)
        return self.alertes.public(horodatage)

    def test_chauffe_lente_buse_et_plateau_suivis_separement(self):
        self.alertes.contexte("prechauffage", 1)
        for t in range(0, 301, 60):
            alertes = self.lire(t, buse=140 + t / 10, consigne_buse=200, plateau=45, consigne_plateau=60)
        self.assertEqual([(a["zone"], a["type"]) for a in alertes], [("buse", "lente")])
        identifiant = alertes[0]["id"]
        self.assertEqual(self.lire(360, buse=196, consigne_buse=200)[0]["id"], identifiant)
        self.assertEqual(self.lire(370, buse=198, consigne_buse=200), [])

    def test_plateau_fixe_et_duree_de_chauffe(self):
        self.alertes.contexte("prechauffage", 1)
        for t in range(0, 600, 60):
            self.assertEqual(self.lire(t, plateau=40, consigne_plateau=60), [])
        alerte, = self.lire(600, plateau=40, consigne_plateau=60)
        self.assertEqual(alerte["zone"], "plateau")
        self.assertEqual(alerte["duree_s"], 600)
        self.assertTrue(alerte["fixe"])
        self.assertEqual(self.lire(620, plateau=40, consigne_plateau=55), [])

    def test_une_longue_pause_de_mesure_ne_compte_pas_dans_la_chauffe(self):
        self.alertes.contexte("prechauffage", 1)
        self.lire(0, buse=140, consigne_buse=200)
        for t in (60, 120, 300, 360, 420, 480, 540):
            self.assertEqual(self.lire(t, buse=140, consigne_buse=200), [])
        alerte, = self.lire(600, buse=140, consigne_buse=200)
        self.assertEqual(alerte["duree_s"], 300)

    def test_chute_apres_stabilisation_et_hysteresis_evenements(self):
        self.alertes.contexte("en_cours", 2)
        for t in (0, 60, 120):
            self.assertEqual(self.lire(t, buse=175, consigne_buse=200), [])
        self.lire(130, buse=199, consigne_buse=200)
        self.lire(150, buse=186, consigne_buse=200)
        alerte, = self.lire(210, buse=182, consigne_buse=200)
        self.assertEqual(alerte["type"], "baisse")
        self.assertEqual(self.lire(225, buse=193, consigne_buse=200)[0]["id"], alerte["id"])
        self.assertEqual(self.lire(230, buse=196, consigne_buse=200), [])
        self.lire(245, buse=185, consigne_buse=200)
        suivante, = self.lire(305, buse=182, consigne_buse=200)
        self.assertNotEqual(suivante["id"], alerte["id"])
        self.assertEqual(self.lire(310, buse=182, consigne_buse=0), [])

    def test_absence_suspend_et_ne_prolonge_pas_la_preuve(self):
        self.alertes.contexte("en_cours", 1)
        self.lire(0, plateau=60, consigne_plateau=60)
        self.lire(10, plateau=40, consigne_plateau=60)
        self.lire(40, plateau=40)
        self.assertEqual(self.lire(70, plateau=40, consigne_plateau=60), [])
        self.lire(80, plateau=60, consigne_plateau=60)
        self.lire(90, plateau=39, consigne_plateau=60)
        alerte, = self.lire(150, plateau=38, consigne_plateau=60)
        self.assertFalse(alerte["suspendue"])
        suspendue, = self.alertes.public(instant(241))
        self.assertTrue(suspendue["suspendue"])
        self.assertEqual(suspendue["id"], alerte["id"])
        self.assertEqual(self.lire(242, plateau=60, consigne_plateau=60), [])

    def test_rapport_incoherent_et_changement_de_tache(self):
        self.alertes.contexte("au_repos", None)
        self.assertEqual(self.lire(0, buse=800, consigne_buse=200), [])
        self.alertes.contexte("en_cours", 3)
        erreur, = self.lire(90, buse=800, consigne_buse=200)
        self.assertEqual(erreur["type"], "mesure_incoherente")
        self.assertIsNone(erreur["mesure"])
        self.alertes.contexte("en_cours", 4)
        self.assertEqual(self.alertes.public(instant(92)), [])

    def test_hors_ligne_conserve_le_dernier_episode_sans_accepter_de_nouvelle_mesure(self):
        self.alertes.contexte("en_cours", 3)
        erreur, = self.lire(90, buse=800, consigne_buse=200)
        self.alertes.contexte("hors_ligne", None)
        suspendue, = self.lire(100, buse=200, consigne_buse=200)
        self.assertEqual(suspendue["id"], erreur["id"])
        self.assertTrue(suspendue["suspendue"])
        self.assertEqual(suspendue["horodatage"], instant(90))
        self.alertes.contexte("en_cours", 3)
        self.assertEqual(self.lire(110, buse=200, consigne_buse=200), [])

    def test_projection_privee_et_traitement_http_mqtt(self):
        heure = instant(0)
        releves = Releves(lambda: heure)
        entree = {"device_status": 1, "is_printing": 2}
        releves.cloud(entree, {"project": {"id": 7, "print_status": 6},
                               "parameter": rapport(buse=800, consigne_buse=200)})
        incoherente, = releves.public()["alertes_thermiques"]
        self.assertEqual(incoherente["source"], "cloud_http")
        self.assertNotIn("buse_c", releves.public()["machine"])
        heure = instant(30)
        releves.mqtt({"type": "tempature", "data": rapport(buse=190, consigne_buse=200)})
        self.assertEqual(releves.public()["alertes_thermiques"], [])
        heure = instant(40)
        releves.cloud({"device_status": 0}, {})
        releves.mqtt({"type": "tempature", "data": rapport(buse=800, consigne_buse=200)})
        self.assertEqual(releves.public()["alertes_thermiques"], [])
