import asyncio
import base64
import tempfile
import unittest
from unittest.mock import AsyncMock, Mock, patch

from aiohttp.test_utils import TestClient, TestServer

from camera_agora import CameraAgora, raison_echec, session_agora
from lecteur import Suivi, application
from pilotage import envoyer_camera

PROPRIETAIRE = "a" * 64
LECTEUR = "b" * 32
SESSION = {
    "appid": "a" * 32, "channel": "video-fictive", "rtc_token": "fixture",
    "client_uid": "12", "encryption_mode": "AES_128_GCM2", "encryption_key": "cle-fictive",
    "encryption_kdf_salt": base64.b64encode(bytes(32)).decode(),
}
REPONSE = {"code": 1, "data": {"shengwang": SESSION, "shengwang_device": {"uid": "13"}}}


class Camera(unittest.IsolatedAsyncioTestCase):
    async def test_transport_ferme_et_session_projetee(self):
        envoyer = AsyncMock(return_value=REPONSE)
        for action, corps in (("ouvrir", {"order_id": 1001, "printer_id": 7, "shengwang_rtc_support": True}),
                              ("fermer", {"order_id": 1002, "printer_id": 7})):
            envoyer.reset_mock()
            await envoyer_camera(envoyer, action, 7)
            envoyer.assert_awaited_once_with(corps)
        with self.assertRaises(ValueError):
            await envoyer_camera(envoyer, 4, 7)
        self.assertEqual(session_agora(REPONSE)["printer_uid"], 13)
        self.assertEqual(session_agora(REPONSE)["encryption_mode"], "aes-128-gcm2")
        self.assertIsNone(session_agora({"code": 1, "data": {"token": {"region": "fictive"}}}))
        for modification in ({"client_uid": True}, {"channel": "https://exemple.invalid/a"},
                             {"encryption_kdf_salt": "AAAA"}, {"encryption_mode": "aucun"}):
            self.assertIsNone(session_agora({"code": 1, "data": {"shengwang": {**SESSION, **modification}}}))

    async def test_un_flux_lie_au_lecteur_et_un_arret(self):
        journal = Mock()
        envoyer = AsyncMock(return_value=REPONSE)
        camera = CameraAgora(journal)
        try:
            self.assertEqual((await camera.ouvrir(PROPRIETAIRE, LECTEUR, envoyer))[0], "ouverte")
            self.assertEqual((await camera.ouvrir(PROPRIETAIRE, "c" * 32, envoyer))[0], "occupee")
            self.assertEqual(await camera.fermer("d" * 64, LECTEUR), "fermee")
            self.assertEqual(envoyer.await_count, 1)
            self.assertEqual(await camera.fermer(PROPRIETAIRE, LECTEUR), "fermee")
            self.assertEqual(await camera.fermer(PROPRIETAIRE, LECTEUR), "fermee")
            self.assertEqual([x.args[0] for x in envoyer.await_args_list], ["ouvrir", "fermer"])
            self.assertEqual([x.args[0]["action"] for x in journal.noter.call_args_list],
                             ["ouvrir-camera", "ouvrir-camera", "fermer-camera", "fermer-camera"])
        finally:
            await camera.arreter()

    async def test_fermeture_avant_ouverture_tardive(self):
        camera = CameraAgora(Mock())
        envoyer = AsyncMock(return_value=REPONSE)
        await camera.fermer(PROPRIETAIRE, LECTEUR)
        self.assertEqual((await camera.ouvrir(PROPRIETAIRE, LECTEUR, envoyer))[0], "fermee")
        envoyer.assert_not_awaited()

    async def test_perte_de_presence_et_rattrapage_arret_incertain(self):
        camera = CameraAgora(Mock())
        arrete = asyncio.Event()
        async def envoyer(action):
            if action == "fermer" and transport.await_count == 2:
                return None
            if action == "fermer":
                arrete.set()
            return REPONSE
        transport = AsyncMock(side_effect=envoyer)
        with patch("camera_agora.DUREE_PRESENCE", 0.02), patch("camera_agora.DELAI_ARRET", 0.02):
            try:
                self.assertEqual((await camera.ouvrir(PROPRIETAIRE, LECTEUR, transport))[0], "ouverte")
                await asyncio.wait_for(arrete.wait(), 1)
                self.assertEqual([x.args[0] for x in transport.await_args_list], ["ouvrir", "fermer", "fermer"])
            finally:
                await camera.arreter()

    async def test_refus_explicite_et_reponse_illisible_distingues(self):
        for reponse, appels in (({"code": 2}, ["ouvrir"]), ({}, ["ouvrir", "fermer"])):
            camera = CameraAgora(Mock())
            envoyer = AsyncMock(side_effect=[reponse, {"code": 1}])
            self.assertEqual((await camera.ouvrir(PROPRIETAIRE, LECTEUR, envoyer))[0], "indisponible")
            await camera.arreter()
            self.assertEqual([x.args[0] for x in envoyer.await_args_list], appels)

    async def test_trois_raisons_d_echec_distinguees(self):
        kinesis = {"code": 1, "data": {"token": {"region": "r-fictive", "tmpSecretKey": "secret-fictif"}}}
        sans_bloc = {"code": 1, "data": {"autre": {}}}
        incomplet = {"code": 1, "data": {"shengwang": {**SESSION, "rtc_token": ""}}}
        illisible = {"code": 1, "data": {"shengwang": "texte"}}
        cas = ((kinesis, "transport_non_pris_en_charge"), (sans_bloc, "identifiants_absents"),
               (incomplet, "identifiants_absents"), ({"code": 2}, "reponse_inattendue"),
               (illisible, "reponse_inattendue"), ({}, "reponse_inattendue"), (None, "reponse_inattendue"))
        for reponse, raison in cas:
            self.assertEqual(raison_echec(reponse or {}), raison)
            camera = CameraAgora(Mock())
            envoyer = AsyncMock(side_effect=[reponse, {"code": 1}])
            etat, echec = await camera.ouvrir(PROPRIETAIRE, LECTEUR, envoyer)
            await camera.arreter()
            self.assertEqual((etat, echec["raison"]), ("indisponible", raison))
            texte = repr(echec)
            for secret in ("secret-fictif", "r-fictive", "fixture", "cle-fictive"):
                self.assertNotIn(secret, texte)

    async def test_diagnostic_d_un_echec_conserve_et_refus_non_ok(self):
        for reponse, demande in (({"code": 2}, "echec"), (None, "echec"), ({"code": 1, "data": {"token": {}}}, "ok")):
            camera = CameraAgora(Mock())
            envoyer = AsyncMock(side_effect=[reponse, {"code": 1}])
            await camera.ouvrir(PROPRIETAIRE, LECTEUR, envoyer)
            await camera.arreter()
            etat, etapes = await camera.diagnostic(PROPRIETAIRE, LECTEUR)
            self.assertEqual(etat, "fermee")
            self.assertEqual({e["id"]: e["etat"] for e in etapes}, {"demande": demande, **(
                {"session": "echec"} if demande == "ok" else {})})

    async def test_diagnostic_des_etapes_mqtt_sans_secret(self):
        camera = CameraAgora(Mock())
        reponse = {"code": 1, "data": {**REPONSE["data"], "msgid": "msg-fictif-1"}}
        try:
            self.assertEqual((await camera.ouvrir(PROPRIETAIRE, LECTEUR, AsyncMock(return_value=reponse)))[0], "ouverte")
            self.assertIsNone((await camera.diagnostic(PROPRIETAIRE, "c" * 32))[1])
            self.assertIsNone((await camera.diagnostic("d" * 64, LECTEUR))[1])
            rapport = lambda etat, msgid="msg-fictif-1", **plus: {"type": "video", "action": "startCapture",
                                                                  "state": etat, "msgid": msgid, **plus}
            camera.observer(rapport("done"))
            camera.observer(rapport("joinSuccess", "autre-msg"))          # autre demande : ignorée
            camera.observer({**rapport("initSuccess"), "type": "print"})   # autre type : ignoré
            camera.observer(rapport("inconnu"))
            camera.observer(rapport("initSuccess", data={"token": "jeton-fictif"}))
            etapes = {e["id"]: e["etat"] for e in (await camera.diagnostic(PROPRIETAIRE, LECTEUR))[1]}
            self.assertEqual(etapes, {"demande": "ok", "session": "ok", "acquittee": "ok", "initialisee": "ok",
                                      "canal_rejoint": "attente", "envoi_demarre": "attente"})
            camera.observer(rapport("pushFailed"))
            etapes = {e["id"]: e["etat"] for e in (await camera.diagnostic(PROPRIETAIRE, LECTEUR))[1]}
            self.assertEqual(etapes["capture_echouee"], "echec")
            texte = repr(await camera.diagnostic(PROPRIETAIRE, LECTEUR))
            for secret in ("msg-fictif-1", "jeton-fictif", "fixture", "cle-fictive", "video-fictive"):
                self.assertNotIn(secret, texte)
        finally:
            await camera.arreter()
        # Le diagnostic survit à la fermeture pour expliquer un échec tardif.
        self.assertEqual((await camera.diagnostic(PROPRIETAIRE, LECTEUR))[0], "fermee")
        self.assertIsNotNone((await camera.diagnostic(PROPRIETAIRE, LECTEUR))[1])

    # #892 : chaque étape de l’ouverture laisse au journal un code fixe et, au plus, une durée.
    async def test_journal_trace_chaque_etape_sans_secret(self):
        codes = []
        camera = CameraAgora(Mock(), codes.append)
        reponse = {"code": 1, "data": {**REPONSE["data"], "msgid": "msg-fictif-1"}}
        rapport = lambda etat, msgid="msg-fictif-1": {"type": "video", "action": "startCapture",
                                                      "state": etat, "msgid": msgid}
        try:
            self.assertEqual((await camera.ouvrir(PROPRIETAIRE, LECTEUR, AsyncMock(return_value=reponse)))[0], "ouverte")
            camera.observer(rapport("joinSuccess", "autre-msg"))
            camera.observer(rapport("pushStarted", "autre-msg"))
            camera.observer(rapport("done"))
            camera.observer(rapport("done"))
            camera.observer(rapport("pushStarted"))
        finally:
            await camera.arreter()
        noms = [code.split(":")[0] for code in codes]
        self.assertEqual(noms, ["camera_demande_envoyee", "camera_session_recue", "camera_etape_autre_demande",
                                "camera_etape_acquittee", "camera_etape_envoi_demarre", "camera_fermeture_confirmee"])
        for code in codes:
            self.assertRegex(code, r"^camera_[a-z_]+(:[0-9]{1,6})?$")
        for code in codes:
            for secret in ("msg-fictif", "autre-msg", "fixture", "cle-fictive", "video-fictive"):
                self.assertNotIn(secret, code)

    async def test_identifiant_d_imprimante_vide_ouvre_et_le_signale(self):
        codes = []
        camera = CameraAgora(Mock(), codes.append)
        for appareil in ({}, {"shengwang_device": None}, {"shengwang_device": {}}):
            codes.clear()
            reponse = {"code": 1, "data": {"shengwang": SESSION, **appareil}}
            try:
                etat, session = await camera.ouvrir(PROPRIETAIRE, LECTEUR, AsyncMock(return_value=reponse))
            finally:
                await camera.arreter()
                camera.arret_service = False
                camera.departs.clear()
                camera.derniere_ouverture = float("-inf")
            self.assertEqual(etat, "ouverte")
            self.assertIsNone(session["printer_uid"])
            self.assertIn("camera_uid_imprimante_absent", codes)

    async def test_imprimante_muette_signalee_apres_le_delai(self):
        for etapes, muette in (((), True), (("initSuccess",), False)):
            codes = []
            camera = CameraAgora(Mock(), codes.append)
            reponse = {"code": 1, "data": {**REPONSE["data"], "msgid": "msg-fictif-1"}}
            with patch("camera_agora.DELAI_MUETTE", 0.02):
                try:
                    self.assertEqual((await camera.ouvrir(PROPRIETAIRE, LECTEUR, AsyncMock(return_value=reponse)))[0],
                                     "ouverte")
                    for etat in etapes:
                        camera.observer({"type": "video", "action": "startCapture", "state": etat,
                                         "msgid": "msg-fictif-1"})
                    await asyncio.sleep(0.06)
                    self.assertEqual("camera_imprimante_muette" in codes, muette)
                    etat, diagnostic = await camera.diagnostic(PROPRIETAIRE, LECTEUR)
                    self.assertEqual(etat, "ouverte")
                    self.assertEqual({e["id"]: e["etat"] for e in diagnostic}["acquittee"], "attente")
                finally:
                    await camera.arreter()
            self.assertIsNone(camera.guet)

    async def test_delai_du_cloud_depasse_conclut_sans_attendre(self):
        codes = []
        camera = CameraAgora(Mock(), codes.append)
        fermetures = []

        async def envoyer(action):
            if action == "ouvrir":
                await asyncio.sleep(1)
            fermetures.append(action)
            return {"code": 1}

        with patch("camera_agora.DELAI_CLOUD", 0.02):
            debut = asyncio.get_running_loop().time()
            etat, echec = await camera.ouvrir(PROPRIETAIRE, LECTEUR, envoyer)
            self.assertLess(asyncio.get_running_loop().time() - debut, 0.5)
        await camera.arreter()
        self.assertEqual(etat, "indisponible")
        self.assertEqual(echec, {"raison": "reponse_inattendue", "diagnostic": [{"id": "demande", "etat": "echec"}]})
        # La vidéo a peut-être démarré malgré la réponse perdue : l’arrêt est envoyé par précaution.
        self.assertEqual(fermetures, ["fermer"])
        self.assertEqual([c.split(":")[0] for c in codes],
                         ["camera_demande_envoyee", "camera_cloud_muet", "camera_fermeture_confirmee"])

    async def test_presence_ne_prolonge_pas_la_limite_maximale(self):
        camera = CameraAgora(Mock())
        fermeture = asyncio.Event()

        async def envoyer(action):
            if action == "fermer":
                fermeture.set()
            return REPONSE

        with patch("camera_agora.DUREE_PRESENCE", 0.1), patch("camera_agora.DUREE_MAX", 0.03):
            try:
                self.assertEqual((await camera.ouvrir(PROPRIETAIRE, LECTEUR, envoyer))[0], "ouverte")
                self.assertEqual(await camera.maintenir(PROPRIETAIRE, LECTEUR), "ouverte")
                await asyncio.wait_for(fermeture.wait(), 0.3)
                self.assertEqual(await camera.maintenir(PROPRIETAIRE, LECTEUR), "fermee")
            finally:
                await camera.arreter()

    async def test_routes_du_lecteur_limitees_en_lecture_seule(self):
        suivi = Suivi(None)
        suivi.ouvrir_camera = AsyncMock(return_value=("ouverte", session_agora(REPONSE)))
        with tempfile.TemporaryDirectory() as dossier, \
                patch.dict("os.environ", {"ATELIER3D_DONNEES": dossier, "ATELIER3D_COMMANDES": "0"}), \
                patch("lecteur.Suivi", return_value=suivi):
            async with TestClient(TestServer(await application())) as client:
                demande = {"session": PROPRIETAIRE, "lecteur": LECTEUR, "imprimante": "c" * 32}
                refus = await client.post("/camera/ouvrir", json={**demande, "order_id": 4})
                self.assertEqual(refus.status, 400)
                inconnu = await client.post("/camera/1003", json=demande)
                self.assertEqual(inconnu.status, 404)
                suivi.ouvrir_camera.assert_not_awaited()
                ouverture = await client.post("/camera/ouvrir", json=demande)
                self.assertEqual(ouverture.status, 200)
                self.assertEqual((await ouverture.json())["etat"], "ouverte")
                suivi.ouvrir_camera.assert_awaited_once_with(PROPRIETAIRE, LECTEUR, "c" * 32)
