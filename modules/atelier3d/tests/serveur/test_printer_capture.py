"""Capture de diagnostic par imprimante (#491) : bornée, limitée à une imprimante, sans valeur privée."""

import json
import types
import unittest
from unittest.mock import AsyncMock, Mock, patch

from anycubic.http_transport import CloudHTTPTransport
from anycubic.mqtt_transport import CloudMQTTTransport
from anycubic.printer_capture import (
    CAPTURE_SECONDS,
    DOWNLOAD_SECONDS,
    PrinterCapture,
    mqtt_kind,
)
from anycubic_cloud_api.const.api_endpoints import API_ENDPOINT
import server

# Valeurs fictives qui ne doivent jamais sortir de la capture.
SERIE = "FAKESERIAL0042ZZ"
JETON = "jeton-fictif-a1b2c3"
COURRIEL = "personne@example.invalid"


def rapport_fictif(temperature=215):
    """Rapport MQTT inventé qui mêle champs utiles, identifiants et valeurs privées."""
    return {
        "type": "multiColorBox",
        "action": "autoUpdateInfo",
        "state": "done",
        "msgid": "0f3c9a2e-7b1d-4c55-9e0a-123456789abc",
        "data": {
            "token": JETON,
            "email": COURRIEL,
            "device_sn": SERIE,
            "curr_nozzle_temp": temperature,
            SERIE: {"humidity": 41},
            "slots": [{"color": [255, 0, 0], "status": 5}, {"color": None, "status": 4}],
        },
    }


class Horloge:
    """Heure monotone pilotée par le test."""

    def __init__(self):
        """Démarre à une heure arbitraire."""
        self.t = 1000.0

    def __call__(self):
        """Renvoie l'heure courante du test."""
        return self.t


class CaptureTests(unittest.TestCase):
    """Le rapport garde les noms et types des champs, jamais les valeurs."""

    def setUp(self):
        """Capture neuve sur une horloge de test."""
        self.horloge = Horloge()
        self.capture = PrinterCapture(clock=self.horloge)

    def test_rapport_sans_valeur_privee(self):
        """Ni jeton, ni courriel, ni numéro de série, ni mesure ne figurent dans l'export."""
        self.capture.start(42)
        self.capture.record(42, "mqtt", "report", rapport_fictif())
        rapport = self.capture.export(42)
        texte = json.dumps(rapport, ensure_ascii=False)
        for prive in (SERIE, JETON, COURRIEL, "0f3c9a2e", "215", "255"):
            self.assertNotIn(prive, texte)
        echantillon = rapport["samples"]["mqtt"][0]
        self.assertEqual(
            echantillon["labels"],
            {"type": "multiColorBox", "action": "autoUpdateInfo", "state": "done"},
        )
        champs = echantillon["fields"]
        self.assertEqual(champs["data.token"], {"type": "texte"})
        self.assertEqual(champs["data.curr_nozzle_temp"], {"type": "entier"})
        self.assertEqual(champs["data.slots"], {"type": "liste", "longueur": 2})
        self.assertEqual(champs["data.slots[].color"], {"type": "liste|vide", "longueur": 3})
        self.assertEqual(champs["data.slots[].color[]"], {"type": "entier"})
        # La clé qui porte un numéro de série est masquée, avec tout son contenu.
        self.assertEqual(echantillon["masked_keys"], 1)
        self.assertNotIn("data.humidity", champs)

    def test_etiquette_qui_ressemble_a_un_identifiant_ecartee(self):
        """Un type inattendu en forme d'identifiant ne devient pas une étiquette."""
        self.capture.start(42)
        self.capture.record(42, "mqtt", "report", {"type": SERIE, "action": "a b", "state": 3})
        self.assertEqual(self.capture.export(42)["samples"]["mqtt"][0]["labels"], {})

    def test_une_seule_imprimante_et_fenetre_bornee(self):
        """Autre imprimante ignorée, cinq minutes de capture, trente minutes pour télécharger."""
        self.assertIsNone(self.capture.export(42))
        self.capture.record(42, "mqtt", "report", {"a": 1})
        self.capture.start(42)
        self.capture.record(7, "mqtt", "report", {"autre": 1})
        self.capture.record("42", "cloud", "printer_info", {"data": {"id": 42}})
        for temperature in range(100):
            self.capture.record(42, "mqtt", "report", rapport_fictif(temperature))
        rapport = self.capture.export(42)
        self.assertIsNone(self.capture.export(7))
        self.assertEqual(rapport["received"], {"mqtt": 100, "cloud": 1})
        # Les rapports de même forme sont regroupés : le volume MQTT n'efface pas le cloud.
        self.assertEqual(len(rapport["samples"]["mqtt"]), 1)
        self.assertEqual(rapport["samples"]["mqtt"][0]["repeats"], 100)
        self.assertEqual(len(rapport["samples"]["cloud"]), 1)

        self.horloge.t += CAPTURE_SECONDS
        self.capture.record(42, "mqtt", "report", {"tardif": 1})
        rapport = self.capture.export(42)
        self.assertFalse(rapport["recording"])
        self.assertEqual(rapport["received"]["mqtt"], 100)
        self.horloge.t += DOWNLOAD_SECONDS - CAPTURE_SECONDS
        self.assertIsNone(self.capture.export(42))

        self.capture.start(7)
        self.assertIsNone(self.capture.export(42))
        self.assertEqual(self.capture.export(7)["received"], {"mqtt": 0, "cloud": 0})

    def test_taille_bornee(self):
        """Un rapport démesuré est tronqué et signalé, sans boucle infinie."""
        self.capture.start(1)
        profond = {}
        noeud = profond
        for _ in range(50):
            noeud["n"] = {}
            noeud = noeud["n"]
        large = {f"champ_{chr(97 + i % 26)}{chr(97 + i // 26 % 26)}": i for i in range(400)}
        self.capture.record(
            1, "mqtt", "report", {"profond": profond, "large": large, "liste": list(range(50))}
        )
        echantillon = self.capture.export(1)["samples"]["mqtt"][0]
        self.assertTrue(echantillon["truncated"])
        self.assertLessEqual(len(echantillon["fields"]), 150)


class VersionsAceTests(unittest.TestCase):
    """La réponse printer_info garde les quatre valeurs de version de l'ACE, rien d'autre (USIN-54)."""

    def setUp(self):
        """Capture neuve sur une horloge de test."""
        self.capture = PrinterCapture(clock=Horloge())
        self.capture.start(42)

    def relever(self, bloc):
        """Enregistre une réponse printer_info fictive et renvoie le relevé des versions ACE."""
        reponse = {"data": {"id": 42, "key": JETON, "multi_color_box_version": bloc}}
        self.capture.record(42, "cloud", "printer_info", reponse)
        echantillon = self.capture.export(42)["samples"]["cloud"][-1]
        self.assertNotIn(JETON, json.dumps(echantillon))
        return echantillon.get("ace_versions")

    def test_quatre_valeurs_et_noms_des_autres_champs(self):
        """Versions, état de mise à jour et nom d'un champ inconnu ressortent ; sa valeur non."""
        releve = self.relever(
            [
                {
                    "box_id": 0,
                    "box_name": "ACE 2 Pro",
                    "firmware_version": "1.1.36",
                    "target_version": "1.1.37",
                    "need_update": 1,
                    "update_status": 0,
                    "latest_version": "9.9.9",
                    SERIE: "x",
                }
            ]
        )
        self.assertEqual(
            releve,
            [
                {
                    "firmware_version": "1.1.36",
                    "target_version": "1.1.37",
                    "need_update": 1,
                    "update_status": 0,
                    "autres_champs": ["box_id", "box_name", "latest_version"],
                    "champs_masques": 1,
                }
            ],
        )
        self.assertNotIn("9.9.9", json.dumps(self.capture.export(42)))

    def test_valeur_inattendue_ecartee(self):
        """Une valeur qui n'a pas la forme d'une version ou d'un petit état n'est pas gardée."""
        releve = self.relever(
            [{"firmware_version": SERIE, "target_version": None, "need_update": COURRIEL}]
        )
        self.assertEqual(releve[0]["firmware_version"], "écartée (texte)")
        self.assertIsNone(releve[0]["target_version"])
        self.assertEqual(releve[0]["need_update"], "écartée (texte)")
        self.assertNotIn(SERIE, json.dumps(self.capture.export(42)))
        self.assertNotIn(COURRIEL, json.dumps(self.capture.export(42)))

    def test_petit_nombre_ecrit_en_texte_garde(self):
        """Le cloud peut envoyer `need_update` et `update_status` en texte : un petit nombre reste visible."""
        releve = self.relever(
            [
                {"need_update": "1", "update_status": "0"},
                {"need_update": "123", "update_status": "12345678901"},
                {"need_update": SERIE, "update_status": "oui"},
            ]
        )
        self.assertEqual(releve[0]["need_update"], "1")
        self.assertEqual(releve[0]["update_status"], "0")
        self.assertEqual(releve[1]["need_update"], "écartée (texte)")
        self.assertEqual(releve[1]["update_status"], "écartée (texte)")
        self.assertEqual(releve[2]["need_update"], "écartée (texte)")
        self.assertEqual(releve[2]["update_status"], "oui")
        self.assertNotIn(SERIE, json.dumps(self.capture.export(42)))

    def test_bloc_absent_ou_isole(self):
        """Sans bloc, aucune clé n'est ajoutée ; un bloc seul est lu comme une liste d'un ACE."""
        reponse = {"data": {"id": 42}}
        self.capture.record(42, "cloud", "printer_info", reponse)
        self.assertNotIn("ace_versions", self.capture.export(42)["samples"]["cloud"][0])
        self.assertEqual(self.relever({"need_update": 0})[0]["need_update"], 0)

    def test_un_changement_de_valeur_ajoute_un_echantillon(self):
        """Deux réponses de même forme mais de versions différentes ne sont pas regroupées."""
        self.relever([{"target_version": "1.1.36", "need_update": 0}])
        self.relever([{"target_version": "1.1.36", "need_update": 0}])
        self.relever([{"target_version": "1.1.37", "need_update": 1}])
        lignes = self.capture.export(42)["samples"]["cloud"]
        self.assertEqual([ligne["repeats"] for ligne in lignes], [2, 1])

    def test_mqtt_sans_versions(self):
        """Un rapport MQTT ne porte jamais ce relevé, même avec un bloc de même nom."""
        self.capture.record(
            42, "mqtt", "report", {"data": {"multi_color_box_version": [{"need_update": 1}]}}
        )
        self.assertNotIn("ace_versions", self.capture.export(42)["samples"]["mqtt"][0])


class SujetMqttTests(unittest.TestCase):
    """Le genre d'un échantillon vient du sujet MQTT, jamais de la clé ni du numéro de boîtier."""

    def test_genres_des_sujets_reels(self):
        racine = "anycubic/anycubicCloud/v1/printer/public/20025/cle-fictive/"
        attendus = {
            "print/report": "print/report",
            "multiColorBox/report": "multiColorBox/report",
            "ota/multiColorBox/2/report": "ota/multiColorBox/report",
            "response": "response",
            "report": "autre",
            "ota/report": "autre",
            f"{SERIE}/report": "autre",
            "": "autre",
        }
        for fin, genre in attendus.items():
            with self.subTest(fin=fin):
                self.assertEqual(mqtt_kind(racine + fin), genre)
        self.assertEqual(mqtt_kind("anycubic/court"), "autre")


class BranchementTests(unittest.IsolatedAsyncioTestCase):
    """Les rapports MQTT et la réponse printer_info du cloud alimentent la capture, sans réseau."""

    async def test_routeur_mqtt_capture_aussi_les_reponses_sans_type(self):
        """Une réponse sans type est capturée mais toujours écartée du traitement."""
        client = CloudMQTTTransport(None, None, debug_logger=Mock())
        client._mqtt_publish_to_printer = Mock()
        imprimante = types.SimpleNamespace(
            id=42, is_available=True, is_busy=False, process_mqtt_update=Mock()
        )
        client._mqtt_subscribed_printers["cle-fictive"] = imprimante
        # Sujets réels : `…/public/{machine_type}/{key}/{type}/report` (REFERENCE-ATELIER-OFFICIEL.md).
        sujet = "anycubic/anycubicCloud/v1/printer/public/20025/cle-fictive/"

        def envoyer(fin, contenu):
            client._mqtt_message_router(
                types.SimpleNamespace(topic=sujet + fin, payload=json.dumps(contenu).encode())
            )

        envoyer("print/report", {"type": "print"})
        client.printer_capture.start(42)
        envoyer("response", {"data": {"code": 200}})
        envoyer("tempature/report", {"type": "tempature", "data": {"curr_nozzle_temp": 200}})
        envoyer("ota/multiColorBox/1/report", {"type": "ota", "action": "reportVersion"})
        envoyer("autre-segment", {"type": "print"})
        rapport = client.printer_capture.export(42)
        self.assertEqual(rapport["received"]["mqtt"], 4)
        self.assertEqual(
            [(e["kind"], e["labels"]) for e in rapport["samples"]["mqtt"]],
            [
                ("response", {}),
                ("tempature/report", {"type": "tempature"}),
                ("ota/multiColorBox/report", {"type": "ota", "action": "reportVersion"}),
                ("autre", {"type": "print"}),
            ],
        )
        self.assertEqual(imprimante.process_mqtt_update.call_count, 4)
        client._mqtt_publish_to_printer.assert_not_called()

    async def test_reponse_printer_info_capturee_pour_la_bonne_imprimante(self):
        """Seule la réponse printer_info de l'imprimante capturée est gardée."""
        capture = PrinterCapture()
        capture.start(42)
        transport = types.SimpleNamespace(
            printer_capture=capture,
            _fetch_ext_resp=AsyncMock(return_value={"code": 1, "data": {"key": JETON}}),
            _build_api_url=lambda endpoint: "https://cloud.invalid" + endpoint.endpoint,
            anycubic_auth=types.SimpleNamespace(get_auth_headers=lambda with_token: {}),
        )
        await CloudHTTPTransport._fetch_api_resp(
            transport, API_ENDPOINT.printer_info, query={"id": "42"}
        )
        await CloudHTTPTransport._fetch_api_resp(
            transport, API_ENDPOINT.printer_info, query={"id": "7"}
        )
        await CloudHTTPTransport._fetch_api_resp(
            transport, API_ENDPOINT.printer_status, query={"id": "42"}
        )
        rapport = capture.export(42)
        self.assertEqual(rapport["received"]["cloud"], 1)
        self.assertEqual(rapport["samples"]["cloud"][0]["fields"]["data.key"], {"type": "texte"})
        self.assertNotIn(JETON, json.dumps(rapport))


class RouteTests(unittest.IsolatedAsyncioTestCase):
    """La route lance la capture de l'imprimante choisie et télécharge un fichier à relire."""

    def moteur(self, api):
        """Moteur fictif : modèle et firmware de démonstration, aucune connexion."""
        return types.SimpleNamespace(
            api=api,
            printer=types.SimpleNamespace(
                id=42,
                machine_name="Kobra S1",
                fw_version=types.SimpleNamespace(firmware_version="2.4.6.8"),
            ),
        )

    def test_routes_declarees(self):
        """POST lance, GET télécharge."""
        routes = {
            (r.method, r.resource.canonical)
            for r in server.app.router.routes()
            if r.resource is not None
        }
        self.assertIn(("POST", "/imprimante-api/diagnostic/capture"), routes)
        self.assertIn(("GET", "/imprimante-api/diagnostic/capture"), routes)

    async def test_lancer_puis_telecharger(self):
        """Sans capture : 404 ; après lancement : fichier joint, sans identifiant de l'imprimante."""
        api = types.SimpleNamespace(printer_capture=PrinterCapture())
        moteur = self.moteur(api)
        with patch.object(server, "request_engine", return_value=moteur):
            consulter = types.SimpleNamespace(method="GET", headers={"X-Capture-State": "1"})
            telecharger = types.SimpleNamespace(method="GET", headers={})
            self.assertEqual(json.loads((await server.diagnostic_capture(consulter)).body), {"capture": None})
            with self.assertRaises(server.web.HTTPNotFound):
                await server.diagnostic_capture(telecharger)
            lance = await server.diagnostic_capture(types.SimpleNamespace(method="POST"))
            self.assertEqual(json.loads(lance.body)["window_seconds"], CAPTURE_SECONDS)
            api.printer_capture.record(42, "mqtt", "report", rapport_fictif())
            etat = json.loads((await server.diagnostic_capture(consulter)).body)["capture"]
            self.assertEqual(set(etat), {"recording", "elapsed_seconds", "window_seconds"})
            self.assertTrue(etat["recording"])
            reponse = await server.diagnostic_capture(telecharger)
        self.assertIn("attachment", reponse.headers["Content-Disposition"])
        self.assertEqual(reponse.headers["Cache-Control"], "no-store")
        corps = json.loads(reponse.body)
        self.assertEqual((corps["model"], corps["firmware"]), ("Kobra S1", "2.4.6.8"))
        self.assertTrue(corps["capture"]["recording"])
        self.assertNotIn(SERIE, reponse.body.decode())
        self.assertNotIn('"42"', reponse.body.decode())

    async def test_sans_cloud(self):
        """Sans connexion, la capture refuse clairement de démarrer."""
        with patch.object(server, "request_engine", return_value=self.moteur(None)):
            with self.assertRaises(server.web.HTTPServiceUnavailable):
                await server.diagnostic_capture(types.SimpleNamespace(method="POST"))


if __name__ == "__main__":
    unittest.main()
