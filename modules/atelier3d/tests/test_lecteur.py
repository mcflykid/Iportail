import base64
import json
from pathlib import Path
import tempfile
import time
import unittest
from unittest.mock import AsyncMock, patch

from anycubic.account_auth import UC
from anycubic.http_transport import AnycubicHTTPUnauthorized
from anycubic_cloud_api.const.api_endpoints import API_ENDPOINT
from lecteur import Client, Compte, Suivi
from releves import Releves

INSTANT = "2026-11-30T16:00:00.000Z"
KOBRA = {"id": 21, "model": "Anycubic Kobra S1", "device_status": 1,
         "machine_type": 9, "key": "fictive", "is_printing": 1}
DETAIL = {"id": 21, "parameter": {"curr_nozzle_temp": 21},
          "multi_color_box": [{"id": 0, "model_id": 40002, "temp": 24}]}


class Projection(unittest.TestCase):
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

    def test_compte_ne_lit_pas_le_jeton_slicer(self):
        self.assertEqual(Compte().slicer_token(), "")


class Transport(unittest.IsolatedAsyncioTestCase):
    async def test_dialogue_fictif_et_refus_archivable(self):
        suivi = Suivi(AsyncMock())
        suivi.compte = AsyncMock()
        suivi.compte.token.return_value = "jeton-fictif"
        suivi.connecter_mqtt = AsyncMock()
        faux_client = AsyncMock()
        faux_client.lire.side_effect = [[KOBRA], DETAIL]
        with patch("lecteur.PROFIL", "profil_disponible"), patch("lecteur.Client", return_value=faux_client):
            premier = await suivi.actualiser()
            self.assertEqual([appel.args[0] for appel in faux_client.lire.await_args_list],
                             [API_ENDPOINT.printer_get_printers, API_ENDPOINT.printer_info])
            self.assertEqual(premier["etat"], "disponible")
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
        suivi.compte = AsyncMock()
        suivi.compte.token.return_value = "jeton-fictif"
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
