"""Vérifie la comparaison expurgée sans transport ni appareil réel."""

import json
import unittest
from types import SimpleNamespace
from unittest.mock import patch

from imprimante.measurement_freshness import Measurements
from atelier.developer_signals import mqtt_summary
import server


class DiagnosticMesuresTests(unittest.IsolatedAsyncioTestCase):
    """Une source ne justifie que les valeurs effectivement reçues dans sa session."""

    def test_sources_distinctes_et_lecture_sans_rafraichissement(self):
        """Le Cloud divergent ne rajeunit pas la valeur MQTT affichée."""
        horloge = [10]
        session = object()
        registre = Measurements(clock=lambda: horloge[0])
        registre.cloud({"parameter": {"curr_nozzle_temp": 180}})
        horloge[0] = 20
        registre.mqtt(
            {
                "type": "tempature",
                "action": "auto",
                "state": "done",
                "data": {"curr_nozzle_temp": 220},
            },
            session,
        )
        horloge[0] = 30
        resultat = registre.diagnostic(session, {"curr_nozzle_temp": 220})
        ligne = next(ligne for ligne in resultat["champs"] if ligne["champ"] == "curr_nozzle_temp")
        self.assertEqual(ligne["valeur_affichee"], 220)
        self.assertEqual(ligne["provenance"], {"state": "fresh", "source": "mqtt", "age_s": 10})
        self.assertEqual(
            [
                (o["source"], o["valeur"], o["age_s"], o["correspond"])
                for o in ligne["observations"]
            ],
            [("cloud", 180, 20, False), ("mqtt", 220, 10, True)],
        )
        self.assertEqual(registre.diagnostic(session, {"curr_nozzle_temp": 220}), resultat)
        horloge[0] = 31
        registre.cloud({"parameter": {}})
        self.assertEqual(registre.view("curr_nozzle_temp", session, displayed=220)["age_s"], 11)
        registre.mqtt(
            {
                "type": "tempature",
                "action": "auto",
                "state": "done",
                "data": {"curr_nozzle_temp": 220},
            },
            session,
        )
        self.assertEqual(registre.view("curr_nozzle_temp", session, displayed=220)["age_s"], 0)

    def test_zero_reconnexion_et_confidentialite(self):
        """Les valeurs inconnues et les identifiants arbitraires ne passent pas la projection."""
        registre = Measurements(clock=lambda: 10)
        session = object()
        registre.mqtt(
            {
                "type": "fan",
                "action": "query",
                "state": "done",
                "data": {"fan_speed_pct": 0, "token": "secret-fictif"},
            },
            session,
        )
        registre.cloud({"multi_color_box": [{"id": 0, "humidity": 0}, {"id": 1, "humidity": 42}]})
        valeurs = {
            "fan_speed_pct": 0,
            "aux_fan_speed_pct": "secret-fictif",
            "box_fan_level": float("nan"),
            "target_nozzle_temp": True,
            "ace:0:humidity": 0,
            "ace:1:humidity": 42,
            "cle-privee": "secret-fictif",
        }
        resultat = registre.diagnostic(object(), valeurs)
        lignes = {ligne["champ"]: ligne for ligne in resultat["champs"]}
        self.assertEqual(lignes["fan_speed_pct"]["provenance"]["state"], "stale")
        self.assertEqual(lignes["fan_speed_pct"]["observations"][0]["session_actuelle"], False)
        self.assertEqual(lignes["ace:0:humidity"]["valeur_affichee"], 0)
        self.assertEqual(lignes["ace:1:humidity"]["valeur_affichee"], 42)
        self.assertIsNone(lignes["aux_fan_speed_pct"]["valeur_affichee"])
        self.assertIsNone(lignes["box_fan_level"]["valeur_affichee"])
        self.assertIsNone(lignes["target_nozzle_temp"]["valeur_affichee"])
        self.assertNotIn("privee", json.dumps(resultat, allow_nan=False))
        self.assertNotIn("secret", json.dumps(resultat, allow_nan=False))
        self.assertLessEqual(len(resultat["champs"]), 20)
        hors_ligne = registre.diagnostic(session, valeurs, en_ligne=False)
        self.assertTrue(
            all(o["etat"] == "stale" for l in hors_ligne["champs"] for o in l["observations"])
        )

    def test_seuils_et_valeur_affichee_sans_releve(self):
        """Les limites exactes ne transforment pas une valeur de projet en mesure reçue."""
        horloge = [0]
        session = object()
        registre = Measurements(clock=lambda: horloge[0])
        registre.cloud({"parameter": {"curr_nozzle_temp": 190}})
        registre.mqtt(
            {"type": "fan", "action": "auto", "state": "done", "data": {"fan_speed_pct": 60}},
            session,
        )
        for instant, etat_cloud, etat_mqtt in [
            (90, "fresh", "fresh"),
            (91, "stale", "fresh"),
            (120, "stale", "fresh"),
            (121, "stale", "stale"),
        ]:
            horloge[0] = instant
            lignes = {
                ligne["champ"]: ligne
                for ligne in registre.diagnostic(
                    session,
                    {"curr_nozzle_temp": 190, "fan_speed_pct": 60, "target_nozzle_temp": 220},
                )["champs"]
            }
            self.assertEqual(lignes["curr_nozzle_temp"]["observations"][0]["etat"], etat_cloud)
            self.assertEqual(lignes["fan_speed_pct"]["observations"][0]["etat"], etat_mqtt)
            self.assertEqual(lignes["target_nozzle_temp"]["raison"], "aucun_releve_concordant")
            self.assertEqual(lignes["target_nozzle_temp"]["observations"], [])

    async def test_api_reserve_la_projection_au_diagnostic_developpeur(self):
        """Le point d’entrée utilise un moteur fictif et ne démarre aucune connexion."""
        moteur = server.Engine()
        moteur.snapshot = lambda: {
            "mqtt_connected": False,
            "printer": {"printer_online": True, "curr_nozzle_temp": 190},
        }
        moteur.measurements.cloud({"parameter": {"curr_nozzle_temp": 190}})
        with patch.object(server, "request_engine", return_value=moteur):
            normal = await server.diagnostic(SimpleNamespace(query={}))
            self.assertNotIn("developer", json.loads(normal.body))
            detail = await server.diagnostic(SimpleNamespace(query={"developer": "1"}))
        resultat = json.loads(detail.body)["developer"]["mesures"]
        ligne = next(l for l in resultat["champs"] if l["champ"] == "curr_nozzle_temp")
        self.assertEqual(ligne["provenance"]["source"], "cloud")
        self.assertEqual(ligne["valeur_affichee"], 190)
        self.assertIsNone(moteur.api)


class DiagnosticMessagesTests(unittest.TestCase):
    """Les noms protocolaires connus restent visibles sans conserver du texte arbitraire."""

    def test_noms_thermiques_et_ace_sans_payload_prive(self):
        """Un rapport thermique ne doit pas être masqué simplement pour son orthographe constructeur."""
        for categorie, action in [
            ("tempature", "auto"),
            ("multiColorBox", "autoUpdateInfo"),
            ("multiColorBox", "getInfo"),
            ("multiColorBox", "autoUpdateDryStatus"),
            ("print", "getSliceParam"),
        ]:
            with self.subTest(categorie=categorie, action=action):
                resultat = mqtt_summary(
                    {"type": categorie, "action": action, "data": {"token": "secret-fictif"}}
                )
                self.assertEqual((resultat["type"], resultat["action"]), (categorie, action))
                self.assertFalse(resultat["type_masque"])
                self.assertFalse(resultat["action_masquee"])
                self.assertNotIn("secret", json.dumps(resultat))
        resultat = mqtt_summary({"type": "secret-fictif", "action": "action-privee"})
        self.assertEqual((resultat["type"], resultat["action"]), ("autre", "autre"))
        self.assertTrue(resultat["type_masque"])
        self.assertTrue(resultat["action_masquee"])
        self.assertNotIn("privee", json.dumps(resultat))

    def test_projection_numerique_bornee_des_messages(self):
        """Un champ numérique autorisé ne rend pas acceptable le reste du message."""
        resultat = mqtt_summary(
            {
                "type": "tempature",
                "action": "auto",
                "data": {
                    "curr_nozzle_temp": 220,
                    "target_hotbed_temp": 0,
                    "curr_hotbed_temp": True,
                    "target_nozzle_temp": float("inf"),
                    "token": "secret-fictif",
                },
            }
        )
        self.assertEqual(
            resultat["champs_numeriques"], {"curr_nozzle_temp": 220, "target_hotbed_temp": 0}
        )
        resultat = mqtt_summary(
            {
                "type": "print",
                "action": "update",
                "data": {
                    "curr_nozzle_temp": 219,
                    "settings": {"target_nozzle_temp": 220, "fan_speed_pct": 60},
                },
            }
        )
        self.assertEqual(
            resultat["champs_numeriques"],
            {"curr_nozzle_temp": 219, "target_nozzle_temp": 220, "fan_speed_pct": 60},
        )
        self.assertNotIn(
            "champs_numeriques", mqtt_summary({"type": "inconnu", "data": {"fan_speed_pct": 100}})
        )
