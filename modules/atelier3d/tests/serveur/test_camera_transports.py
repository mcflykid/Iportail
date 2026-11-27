"""Matrice des transports caméra (#477) sur réponses fictives : Agora conservé, Kinesis signalé, rien de privé publié."""

import asyncio, json, types, unittest
from unittest.mock import AsyncMock, Mock, patch
from anycubic.cloud_functions import CloudAPIFunctions
from anycubic.exceptions import AnycubicCameraSessionError
import server as adapter

SECRET = "fixture-private"


def agora_block():
    """Bloc Agora complet, de la forme lue par Slicer Next 2.0.0.6 (`data.shengwang`)."""
    return {
        "appid": f"{SECRET}-app",
        "channel": f"{SECRET}-channel",
        "rtc_token": f"{SECRET}-rtc",
        "client_uid": "123",
        "encryption_kdf_salt": "Zml4dHVyZQ==",
        "encryption_key": f"{SECRET}-key",
        "encryption_mode": "AES_128_GCM2",
    }


def kvs_block():
    """Identifiants AWS temporaires, de la forme lue par Slicer Next 2.0.0.6 (`data.token`)."""
    return {
        "region": f"{SECRET}-region",
        "tmpSecretId": f"{SECRET}-id",
        "tmpSecretKey": f"{SECRET}-secret",
        "sessionToken": f"{SECRET}-session",
        "expiration": 1700000000,
    }


def reply(**data):
    """Enveloppe une réponse acceptée de l’ordre 1001 avec sa référence de corrélation."""
    return {"code": 1, "msg": f"{SECRET}-msg", "data": {"msgid": f"{SECRET}-msgid", **data}}


class CameraTransportMatrix(unittest.IsolatedAsyncioTestCase):
    """Chaque ligne de docs/protocole/CAMERA-TRANSPORTS.md a sa réponse fictive et son résultat attendu."""

    async def session(self, response):
        """Lit la réponse avec le code de l’atelier, sans cloud ni imprimante."""
        client = types.SimpleNamespace(_fetch_api_resp=AsyncMock(return_value=response))
        result = await CloudAPIFunctions.get_camera_session(client, types.SimpleNamespace(id=7))
        client._fetch_api_resp.assert_awaited_once()
        return result

    async def test_agora_is_kept_even_when_aws_credentials_are_also_sent(self):
        """Agora reste prioritaire : un bloc AWS en plus ne change ni la session ni son résumé."""
        for response in (
            reply(shengwang=agora_block()),
            reply(shengwang=agora_block(), token=kvs_block()),
        ):
            with self.subTest(keys=sorted(response["data"])):
                result = await self.session(response)
                self.assertEqual(result.rtc_token, f"{SECRET}-rtc")
                self.assertEqual(result.safe_summary["transport"], "Agora")
                self.assertNotIn(SECRET, repr(result))
                self.assertNotIn(SECRET, json.dumps(result.safe_summary))
                self.assertNotIn("tmpSecretKey", json.dumps(result.data))

    async def test_each_unplayable_answer_has_one_fixed_reason(self):
        """Kinesis complet ou incomplet, transport inconnu, réponse vide ou refusée : raison fixe, jamais rejouée."""
        incomplete = kvs_block()
        del incomplete["sessionToken"]
        cases = [
            (reply(token=kvs_block()), "unsupported_transport"),
            (reply(token=incomplete), "unsupported_transport"),
            (reply(tutk={"uid": f"{SECRET}-tutk"}), "missing_credentials"),
            (reply(), "missing_credentials"),
            (reply(shengwang={"appid": f"{SECRET}-app"}), "missing_credentials"),
            ({"code": 0, "msg": f"{SECRET}-msg", "data": None}, "invalid_format"),
            (reply(shengwang=[f"{SECRET}-list"]), "invalid_format"),
        ]
        for response, reason in cases:
            with self.subTest(reason=reason, keys=sorted(response.get("data") or {})):
                with self.assertRaises(AnycubicCameraSessionError) as caught:
                    await self.session(response)
                self.assertEqual(caught.exception.reason, reason)
                self.assertNotIn(SECRET, str(caught.exception))
                self.assertNotIn(SECRET, repr(caught.exception))
                self.assertIsNone(caught.exception.__cause__)
                self.assertFalse(adapter.camera_transport_failure(caught.exception))

    async def test_open_order_shape_matches_the_slicer(self):
        """Ordre 1001 entier et drapeau Agora au premier niveau, comme le module de Slicer Next 2.0.0.6."""
        client = types.SimpleNamespace(
            _fetch_api_resp=AsyncMock(return_value=reply(token=kvs_block()))
        )
        with self.assertRaises(AnycubicCameraSessionError):
            await CloudAPIFunctions.get_camera_session(client, types.SimpleNamespace(id=7))
        params = client._fetch_api_resp.call_args.kwargs["params"]
        self.assertEqual(params, {"order_id": 1001, "printer_id": 7, "shengwang_rtc_support": True})


class CameraUnsupportedRoute(unittest.IsolatedAsyncioTestCase):
    """Un compte Kinesis reçoit un refus clair, sans boucle, sans cache et sans secret dans les journaux."""

    async def asyncSetUp(self):
        """Moteur local dont l’imprimante lit une réponse Kinesis fictive avec le vrai code de lecture."""
        self.client = types.SimpleNamespace(
            _fetch_api_resp=AsyncMock(return_value=reply(token=kvs_block()))
        )
        printer = types.SimpleNamespace(
            id=7,
            get_camera_session=lambda: CloudAPIFunctions.get_camera_session(
                self.client, types.SimpleNamespace(id=7)
            ),
        )
        self.engine = types.SimpleNamespace(
            printer=printer,
            api=types.SimpleNamespace(_send_anycubic_order=AsyncMock()),
            camera=None,
            last_session=0,
            lock=asyncio.Lock(),
            command_lock=asyncio.Lock(),
            camera_viewers=set(),
            camera_viewer_expiries={},
            camera_departures={},
            camera_owner=None,
            camera_expiry_task=None,
            camera_close_task=None,
            event=Mock(),
        )
        patcher = patch.object(adapter, "engine", self.engine)
        patcher.start()
        self.addCleanup(patcher.stop)

    async def test_unsupported_transport_is_a_clear_conflict_without_retry_or_cache(self):
        """Réponse 409 `unsupported_transport`, un seul appel cloud, aucune session gardée ni fermeture inventée."""
        request = types.SimpleNamespace(
            headers={"X-Camera-Viewer": "0" * 8 + "-0000-0000-0000-" + "0" * 12}
        )
        with self.assertLogs(adapter.OPS_LOG, "DEBUG") as records:
            response = await adapter.errors(request, adapter.camera)
        body = json.loads(response.body)
        self.assertEqual(response.status, 409)
        self.assertEqual(body["camera_error"], "unsupported_transport")
        self.assertNotIn(SECRET, response.body.decode())
        self.assertNotIn(SECRET, str(records.output))
        self.assertEqual(
            [record._operational_event for record in records.records], ["camera_session_failed"]
        )
        self.client._fetch_api_resp.assert_awaited_once()
        self.assertIsNone(self.engine.camera)
        self.assertEqual(self.engine.camera_viewers, set())
        self.assertIsNone(self.engine.camera_close_task)
        self.engine.api._send_anycubic_order.assert_not_awaited()
        self.engine.event.assert_called_once_with("Caméra", "unsupported_transport")


if __name__ == "__main__":
    unittest.main()
