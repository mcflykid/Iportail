"""Tests isolés : account auth, sans commande physique ni connexion au cloud."""

import asyncio, base64, hashlib, json, os, pathlib, tempfile, time, unittest
from unittest.mock import AsyncMock, MagicMock
from types import SimpleNamespace
from unittest.mock import patch
from aiohttp import web
from aiohttp.test_utils import TestClient, TestServer
import server as adapter
from anycubic.account_auth import AccountAuth, AccountLoginRejected, AccountRefreshRejected
from imprimante.printer_registry import select_printer


def token(sub="owner", exp=None):
    """Renvoie un JWT fictif non signé ; sub et exp pilotent l’identité et l’expiration du scénario."""
    body = {
        "iss": "https://uc.makeronline.com",
        "tokenType": "access-token",
        "sub": sub,
        "exp": exp or time.time() + 86400,
    }
    return (
        "header."
        + base64.urlsafe_b64encode(json.dumps(body).encode()).decode().rstrip("=")
        + ".sig"
    )


class AccountTests(unittest.IsolatedAsyncioTestCase):
    """Vérifications du renouvellement et de la persistance privée de la session de compte."""

    def setUp(self):
        """Prépare des données et doublures isolées pour chaque scénario."""
        self.tmp = tempfile.TemporaryDirectory()
        self.root = pathlib.Path(self.tmp.name)
        (self.root / "credentials").write_text(
            json.dumps({"email": "test@example.test", "password": "test-only"})
        )
        self.a = AccountAuth(
            self.root / "credentials", self.root / "session", self.root / "fallback"
        )

    def tearDown(self):
        """Libère les fichiers temporaires créés par le scénario."""
        self.tmp.cleanup()

    def test_local_expiry_contains_only_the_expiration_claim(self):
        """Le mode compte et les jetons opaques n’ont pas de date affichable."""
        expiry = int(time.time()) + 86400
        current = token(sub="private-identity", exp=expiry)
        self.assertIsNone(self.a.token_expiry(current))
        self.a.credentials.unlink()
        self.a.fallback.write_text(current)
        self.assertEqual(self.a.token_expiry(), expiry)
        self.assertIsNone(self.a.token_expiry("opaque-token"))

    async def test_login_binds_code_to_pkce_and_persists(self):
        """Vérifie que le code est lié au vérificateur PKCE et la session est persistée."""
        self.a.post = AsyncMock(
            side_effect=[
                {"status": "ok", "data": "code"},
                {"access_token": token(), "refresh_token": "test-refresh"},
            ]
        )
        await self.a.login(None)
        calls = self.a.post.await_args_list
        params = calls[0].kwargs["params"]
        verifier = calls[1].kwargs["data"]["code_verifier"]
        self.assertEqual(
            params["code_challenge"],
            base64.urlsafe_b64encode(hashlib.sha256(verifier.encode()).digest())
            .decode()
            .rstrip("="),
        )
        self.assertEqual(self.a.path.stat().st_mode & 0o777, 0o600)
        b = AccountAuth(self.root / "credentials", self.a.path)
        b.login = AsyncMock()
        self.assertEqual(await b.token(None), self.a.state["access_token"])
        b.login.assert_not_called()

    async def test_configure_account_stores_only_after_simulated_cloud_login_succeeds(self):
        """Un compte valide est écrit en 0600 après le parcours PKCE, sans retourner son mot de passe."""
        self.a.post = AsyncMock(
            side_effect=[
                {"status": "ok", "data": "fixture-code"},
                {"access_token": token(), "refresh_token": "fixture-refresh"},
            ]
        )
        await self.a.configure(None, "fixture@example.test", "fixture-secret")
        self.assertEqual(json.loads(self.a.credentials.read_text()), {
            "email": "fixture@example.test", "password": "fixture-secret"
        })
        self.assertEqual(self.a.credentials.stat().st_mode & 0o777, 0o600)
        self.assertEqual(self.a.path.stat().st_mode & 0o777, 0o600)
        self.assertEqual(self.a.post.await_args_list[0].kwargs["body"]["username"], "fixture@example.test")
        self.assertEqual(self.a.post.await_args_list[0].kwargs["body"]["password"], "fixture-secret")

    async def test_refused_or_malformed_candidate_never_replaces_existing_working_account(self):
        """Un mauvais formulaire ne modifie ni les identifiants ni le jeton déjà fonctionnel."""
        self.a.save({"access_token": token(), "refresh_token": "fixture-refresh"})
        self.a.credentials.write_text(json.dumps({"email": "old@example.test", "password": "old-only"}))
        previous_credentials = self.a.credentials.read_bytes()
        previous_session = self.a.path.read_bytes()
        self.a.post = AsyncMock(side_effect=AccountLoginRejected("refus fournisseur privé"))
        with self.assertRaisesRegex(ValueError, "identifiants ou les contrôles du compte"):
            await self.a.configure(None, "new@example.test", "wrong-only")
        self.assertEqual(self.a.credentials.read_bytes(), previous_credentials)
        self.assertEqual(self.a.path.read_bytes(), previous_session)
        with self.assertRaisesRegex(ValueError, "Adresse e-mail"):
            await self.a.configure(None, "not-an-email", "wrong-only")
        self.assertEqual(self.a.credentials.read_bytes(), previous_credentials)

    async def test_reject_account_switch_without_overwriting(self):
        """Vérifie que un autre compte ne peut pas écraser la session enregistrée."""
        self.a.save({"access_token": token()})
        before = self.a.path.read_text()
        with self.assertRaises(RuntimeError):
            self.a.save({"access_token": token("other")})
        self.assertEqual(self.a.path.read_text(), before)

    async def test_refused_refresh_keeps_valid_access_token_without_blocking(self):
        """Jeton d'accès valide et renouvellement refusé : l'atelier continue, sans blocage ni nouvelle connexion."""
        self.a.save({"access_token": token(), "refresh_token": "fixture"})
        kept = self.a.state["access_token"]
        self.a.state["obtained_at"] = 0
        self.a.refresh = AsyncMock(side_effect=AccountRefreshRejected("détail fournisseur"))
        self.a.login = AsyncMock()
        for _ in range(3):
            self.assertEqual(await self.a.token(None), kept)
        self.assertFalse(self.a.login_blocked)
        self.assertGreater(self.a.retry_after, time.time())
        self.a.refresh.assert_awaited_once()
        self.a.login.assert_not_awaited()
        self.assertNotIn("détail fournisseur", self.a.notice)

    async def test_refused_refresh_with_expired_token_logs_in_again(self):
        """Jeton expiré et renouvellement refusé : une connexion avec les identifiants rétablit la session."""
        self.a.state = {
            "access_token": token(exp=time.time() - 5),
            "refresh_token": "fixture",
            "obtained_at": time.time(),
        }
        self.a.refresh = AsyncMock(side_effect=AccountRefreshRejected("détail"))
        replacement = token(exp=time.time() + 172800)

        async def login(session):
            """Simule une connexion réussie."""
            self.a.save({"access_token": replacement, "refresh_token": "fixture-new"})

        self.a.login = AsyncMock(side_effect=login)
        self.assertEqual(await self.a.token(None), replacement)
        self.a.login.assert_awaited_once()
        self.assertFalse(self.a.login_blocked)
        self.assertIsNone(self.a.notice)

    async def test_refused_refresh_then_refused_login_requests_manual_reconnection(self):
        """Si la connexion est refusée à son tour, l'atelier demande la reconnexion sans boucler sur le mot de passe."""
        for obtain in (self.a.token, self.a.renew_after_rejection):
            self.a.state = {
                "access_token": token(exp=time.time() - 5),
                "refresh_token": "fixture",
                "obtained_at": 0,
            }
            self.a.retry_succeeded()
            self.a.refresh = AsyncMock(side_effect=AccountRefreshRejected("détail fournisseur"))
            self.a.login = AsyncMock(side_effect=AccountLoginRejected("détail connexion"))
            for _ in range(2):
                with self.assertRaisesRegex(RuntimeError, "Reconnectez votre compte Anycubic"):
                    await obtain(None)
            self.a.refresh.assert_awaited_once()
            self.a.login.assert_awaited_once()
            self.assertTrue(self.a.login_blocked)
            self.assertNotIn("détail", self.a.notice)

    async def test_known_rejected_token_and_refused_refresh_logs_in_again(self):
        """Un jeton refusé par le cloud et un refresh refusé passent aussi par la connexion."""
        self.a.save({"access_token": token(), "refresh_token": "fixture"})
        self.a.refresh = AsyncMock(side_effect=AccountRefreshRejected("détail"))
        replacement = token(exp=time.time() + 172800)

        async def login(session):
            """Simule une connexion réussie."""
            self.a.save({"access_token": replacement, "refresh_token": "fixture-new"})

        self.a.login = AsyncMock(side_effect=login)
        self.assertEqual(await self.a.renew_after_rejection(None), replacement)

    async def test_refresh_refusal_is_logged_with_code_and_message_but_no_secret(self):
        """Le journal garde le code et le message d'Anycubic, jamais un jeton ni une adresse."""
        secret = "fixture-" + "x" * 40
        self.a.save({"access_token": token(), "refresh_token": secret})
        self.a.state["obtained_at"] = 0
        session = MagicMock()
        response = MagicMock(status=400)
        response.json = AsyncMock(
            return_value={
                "error": "invalid_grant",
                "error_description": f"jeton {secret} pour test@example.test déjà utilisé",
                "code": 10042,
                "refresh_token": secret,
            }
        )
        session.post.return_value.__aenter__ = AsyncMock(return_value=response)
        with self.assertLogs("cloud_page.account", "WARNING") as logs:
            await self.a.token(session)
        text = " ".join(logs.output)
        for expected in ("HTTP 400", "invalid_grant", "10042", "déjà utilisé"):
            self.assertIn(expected, text)
        for private in (secret, "test@example.test", self.a.state["access_token"]):
            self.assertNotIn(private, text)

    async def test_refresh_refusal_on_401_logs_status_even_without_body(self):
        """Un refus HTTP 401 dont le corps est illisible est journalisé avec son statut."""
        session = MagicMock()
        response = MagicMock(status=401)
        response.json = AsyncMock(side_effect=ValueError())
        session.post.return_value.__aenter__ = AsyncMock(return_value=response)
        self.a.state = {"refresh_token": "fixture"}
        with self.assertRaises(AccountRefreshRejected) as caught:
            await self.a.refresh(session)
        self.assertIn("HTTP 401", caught.exception.reason)

    async def test_valid_session_survives_provider_outage_with_backoff(self):
        """Vérifie que une session valide reste utilisable pendant le délai de repli."""
        self.a.save({"access_token": token()})
        self.a.state["obtained_at"] = 0
        self.a.login = AsyncMock(side_effect=RuntimeError())
        expected = self.a.state["access_token"]
        self.assertEqual(await self.a.token(None), expected)
        self.assertEqual(await self.a.token(None), expected)
        self.a.login.assert_awaited_once()

    async def test_expired_session_is_not_returned_on_failure(self):
        """Vérifie que une session expirée n’est jamais utilisée comme repli."""
        self.a.state = {"access_token": token(exp=time.time() - 5)}
        self.a.login = AsyncMock(side_effect=RuntimeError())
        with self.assertRaises(RuntimeError):
            await self.a.token(None)

    async def test_known_rejected_access_is_renewed_even_before_jwt_expiry(self):
        """Vérifie que un jeton refusé est renouvelé même avant son expiration déclarée."""
        self.a.save({"access_token": token()})
        old = self.a.state["access_token"]

        async def login(session):
            """Simule une connexion réussie en remplaçant la session expirée par un jeton fictif."""
            self.a.save({"access_token": token(exp=time.time() + 172800)})

        self.a.login = AsyncMock(side_effect=login)
        self.assertNotEqual(await self.a.renew_after_rejection(None), old)
        self.a.login.assert_awaited_once()

    async def test_known_rejected_token_never_returned_during_outage(self):
        """Vérifie que un jeton explicitement refusé ne sert pas de repli pendant une panne."""
        self.a.save({"access_token": token()})
        self.a.login = AsyncMock(side_effect=RuntimeError())
        for _ in range(2):
            with self.assertRaises(RuntimeError):
                await self.a.renew_after_rejection(None)
        self.a.login.assert_awaited_once()

    async def test_concurrent_expiration_uses_one_refresh_and_propagates_new_token(self):
        """Les appels simultanés attendent le même renouvellement et obtiennent tous le jeton persisté."""
        self.a.state = {
            "access_token": token(exp=time.time() + 60),
            "refresh_token": "fixture-refresh",
            "obtained_at": 0,
        }
        replacement = token(exp=time.time() + 172800)

        async def refresh(session):
            """Simule un seul aller-retour de renouvellement et sa persistance privée."""
            await asyncio.sleep(0)
            self.a.save({"access_token": replacement, "refresh_token": "fixture-refresh"})

        self.a.refresh = AsyncMock(side_effect=refresh)
        self.a.login = AsyncMock()
        values = await asyncio.gather(*(self.a.token(None) for _ in range(6)))
        self.assertEqual(values, [replacement] * 6)
        self.a.refresh.assert_awaited_once()
        self.a.login.assert_not_awaited()
        self.assertEqual(json.loads(self.a.path.read_text())["access_token"], replacement)

    async def test_refresh_retains_existing_refresh_token_when_provider_omits_it(self):
        """Un renouvellement valide ne perd pas la possibilité du renouvellement suivant."""
        self.a.save({"access_token": token(), "refresh_token": "fixture-refresh"})
        replacement = token(exp=time.time() + 172800)
        self.a.post = AsyncMock(return_value={"access_token": replacement})
        await self.a.refresh(None)
        self.assertEqual(self.a.state["refresh_token"], "fixture-refresh")
        self.assertEqual(self.a.state["access_token"], replacement)
        self.assertEqual(self.a.path.stat().st_mode & 0o777, 0o600)

    async def test_rejected_account_switch_keeps_original_session_and_sanitizes_error(self):
        """Le refus explicite ne permet ni un changement de compte ni un retour du jeton rejeté."""
        self.a.save({"access_token": token(), "refresh_token": "fixture-private-refresh"})
        before = self.a.path.read_text()
        self.a.refresh = AsyncMock(side_effect=AccountRefreshRejected("fixture-private-provider"))

        async def login(session):
            """Le faux fournisseur tente de répondre avec une autre identité."""
            self.a.save({"access_token": token("fixture-other-account")})

        self.a.login = AsyncMock(side_effect=login)
        with self.assertRaises(RuntimeError) as caught:
            await self.a.renew_after_rejection(None)
        self.assertEqual(self.a.path.read_text(), before)
        self.assertNotIn("fixture-private", str(caught.exception))
        self.assertNotIn("fixture-other", str(caught.exception))

    def test_malformed_claims_are_rejected_without_type_errors(self):
        """Un JWT illisible, sans identité ou à expiration non numérique n’interrompt pas le mécanisme de repli."""
        payload = {
            "iss": "https://uc.makeronline.com",
            "tokenType": "access-token",
            "sub": "fixture-owner",
            "exp": time.time() + 86400,
        }
        bodies = [
            [],
            {**payload, "exp": "fixture-private-invalid"},
            {**payload, "exp": None},
            {**payload, "exp": float("inf")},
            {**payload, "sub": None},
        ]
        for body in bodies:
            value = (
                "header."
                + base64.urlsafe_b64encode(json.dumps(body).encode()).decode().rstrip("=")
                + ".sig"
            )
            self.assertFalse(self.a.valid(value))
        for value in [None, {}, "not-a-token"]:
            self.assertFalse(self.a.valid(value))

    async def test_rejected_login_never_exchanges_code(self):
        """Vérifie que un refus de connexion empêche tout échange du code."""
        self.a.post = AsyncMock(return_value={"status": "error", "data": None})
        with self.assertRaises(RuntimeError):
            await self.a.login(None)
        self.assertEqual(self.a.post.await_count, 1)
        self.assertFalse(self.a.path.exists())

    async def test_explicit_refusal_stops_password_retries_until_configuration_changes(self):
        """Un refus reste bloqué même longtemps après ; une configuration corrigée permet un essai."""
        self.a.post = AsyncMock(return_value={"status": "error", "data": None})
        for _ in range(3):
            self.a.retry_after = 0
            with self.assertRaisesRegex(RuntimeError, "vérifiez les identifiants"):
                await self.a.token(None)
        self.assertEqual(self.a.post.await_count, 1)
        self.assertTrue(self.a.login_blocked)
        self.a.credentials.write_text(
            json.dumps({"email": "test@example.test", "password": "corrected-fixture-only"})
        )
        self.a.post = AsyncMock(
            side_effect=[
                {"status": "ok", "data": "fixture-code"},
                {"access_token": token(), "refresh_token": "fixture-refresh"},
            ]
        )
        await self.a.token(None)
        self.assertFalse(self.a.login_blocked)
        self.assertIsNone(self.a.notice)

    async def test_network_refresh_failure_never_resubmits_password_and_backs_off(self):
        """Les pannes réseau gardent le refresh et augmentent le délai, sans connexion par mot de passe."""
        self.a.state = {
            "access_token": token(exp=time.time() - 1),
            "refresh_token": "fixture-refresh",
            "obtained_at": 0,
        }
        self.a.refresh = AsyncMock(side_effect=TimeoutError())
        self.a.login = AsyncMock()
        for expected in [30, 60, 120, 240, 480, 960, 1800, 1800]:
            self.a.retry_after = 0
            before = time.time()
            with self.assertRaises(RuntimeError):
                await self.a.token(None)
            self.assertGreaterEqual(self.a.retry_after, before + expected)
            self.assertLess(self.a.retry_after, time.time() + expected + 1)
            with self.assertRaises(RuntimeError):
                await self.a.token(None)
        self.assertEqual(self.a.refresh.await_count, 8)
        self.a.login.assert_not_awaited()

    async def test_http_bad_request_with_invalid_grant_requires_reconnection(self):
        """Un refus OAuth explicite reste identifiable avec le statut HTTP 400."""
        session = MagicMock()
        response = MagicMock(status=400)
        response.json = AsyncMock(return_value={"error": "invalid_grant"})
        session.post.return_value.__aenter__ = AsyncMock(return_value=response)
        with self.assertRaises(AccountRefreshRejected):
            await self.a.post(session, "/api/login/oauth/refresh_token")

    async def test_http_refusal_is_distinct_from_server_outage(self):
        """Les statuts de refus n’exigent aucun message fournisseur et les 5xx restent temporaires."""
        for status in [401, 403, 503]:
            session = MagicMock()
            response = MagicMock()
            response.status = status
            response.json = AsyncMock(return_value={"message": "fixture-private-detail"})
            session.post.return_value.__aenter__ = AsyncMock(return_value=response)
            with self.assertRaises(RuntimeError) as caught:
                await self.a.post(session, "/api/login")
            self.assertEqual(
                isinstance(caught.exception, AccountLoginRejected), status in [401, 403]
            )
            self.assertNotIn("fixture-private", str(caught.exception))

    async def test_manual_reconnect_rearms_a_blocked_account(self):
        """Compte bloqué après un refus, identifiants valides : un clic débloque et enregistre la session."""
        self.a.login_blocked = True
        self.a.notice = (
            "Renouvellement de la session Anycubic refusé. Reconnectez votre compte Anycubic."
        )
        self.a.retry_after = time.time() + 600
        self.a.post = AsyncMock(
            side_effect=[
                {"status": "ok", "data": "fixture-code"},
                {"access_token": token(), "refresh_token": "fixture-refresh"},
            ]
        )
        await self.a.reconnect(None)
        self.assertFalse(self.a.login_blocked)
        self.assertIsNone(self.a.notice)
        self.assertEqual(self.a.retry_after, 0)
        self.assertEqual(self.a.post.await_count, 2)
        self.assertTrue(self.a.valid(self.a.state["access_token"]))

    async def test_manual_reconnect_refused_stays_blocked_with_clear_message(self):
        """Identifiants refusés : le compte reste bloqué et l'erreur ne contient aucun secret."""
        self.a.login_blocked = True
        self.a.post = AsyncMock(
            side_effect=AccountLoginRejected(
                "Connexion Anycubic refusée : vérifiez les identifiants."
            )
        )
        with self.assertRaisesRegex(ValueError, "vérifiez les identifiants") as caught:
            await self.a.reconnect(None)
        self.assertTrue(self.a.login_blocked)
        self.assertNotIn("test-only", str(caught.exception))
        self.assertNotIn("test@example.test", str(caught.exception))

    async def test_manual_reconnect_outage_reports_a_temporary_failure(self):
        """Panne du fournisseur : message de panne temporaire, sans bloquer définitivement le compte."""
        self.a.post = AsyncMock(side_effect=RuntimeError("Connexion au compte Anycubic refusée"))
        with self.assertRaisesRegex(ValueError, "temporairement indisponible"):
            await self.a.reconnect(None)
        self.assertFalse(self.a.login_blocked)
        self.assertGreater(self.a.retry_after, time.time())

    async def test_two_close_manual_reconnects_make_a_single_attempt(self):
        """Deux clics rapprochés : une seule tentative réseau, le second est refusé avec un délai."""
        self.a.post = AsyncMock(side_effect=AccountLoginRejected("Connexion Anycubic refusée."))
        with self.assertRaises(ValueError):
            await self.a.reconnect(None)
        with self.assertRaisesRegex(ValueError, "Patientez"):
            await self.a.reconnect(None)
        self.assertEqual(self.a.post.await_count, 1)
        self.a.manual_attempt -= 31
        with self.assertRaisesRegex(ValueError, "refusée"):
            await self.a.reconnect(None)
        self.assertEqual(self.a.post.await_count, 2)

    async def test_manual_reconnect_without_credentials_makes_no_attempt(self):
        """Sans identifiants enregistrés (mode jeton du logiciel de découpe), aucune tentative n'a lieu."""
        self.a.credentials.unlink()
        self.a.post = AsyncMock()
        with self.assertRaisesRegex(ValueError, "Aucun compte Anycubic enregistré"):
            await self.a.reconnect(None)
        self.a.post.assert_not_awaited()


class AccountReconnectRouteTests(unittest.IsolatedAsyncioTestCase):
    """La route de relance réarme l'authentification du moteur sans toucher à l'imprimante."""

    async def test_route_rearms_after_a_simulated_refusal_and_reports_failure_clearly(self):
        """Après un refus simulé, la route débloque le compte ; si la reconnexion échoue, l'erreur est claire."""
        with tempfile.TemporaryDirectory() as tmp:
            root = pathlib.Path(tmp)
            (root / "credentials").write_text(
                json.dumps({"email": "a@example.test", "password": "x"})
            )
            account = AccountAuth(root / "credentials", root / "session", root / "fallback")
            account.login_blocked = True
            account.notice = "Reconnectez votre compte Anycubic."
            owner = SimpleNamespace(account=account, session=object(), fleet_registry=None)
            account.post = AsyncMock(
                side_effect=[
                    {"status": "ok", "data": "fixture-code"},
                    {"access_token": token(), "refresh_token": "fixture-refresh"},
                ]
            )
            with patch.object(adapter, "engine", owner):
                response = await adapter.account_reconnect(None)
                self.assertTrue(json.loads(response.text)["ok"])
                self.assertFalse(account.login_blocked)
                account.manual_attempt -= 31
                account.post = AsyncMock(
                    side_effect=AccountLoginRejected("Connexion Anycubic refusée.")
                )
                with self.assertRaisesRegex(ValueError, "refusée"):
                    await adapter.account_reconnect(None)
                self.assertTrue(account.login_blocked)

    async def test_http_reconnect_runs_pkce_login_with_simulated_user_center(self):
        """Le vrai endpoint déclenche le login PKCE sans appeler le réseau externe."""
        with tempfile.TemporaryDirectory() as tmp:
            root = pathlib.Path(tmp)
            (root / "credentials").write_text(
                json.dumps({"email": "fixture@example.test", "password": "fixture-only"})
            )
            account = AccountAuth(root / "credentials", root / "session", root / "fallback")
            account.post = AsyncMock(
                side_effect=[
                    {"status": "ok", "data": "fixture-code"},
                    {"access_token": token(), "refresh_token": "fixture-refresh"},
                ]
            )
            owner = SimpleNamespace(account=account, session=object(), fleet_registry=None)
            app = web.Application()
            app.router.add_post("/imprimante-api/account/reconnect", adapter.account_reconnect)
            with patch.object(adapter, "engine", owner):
                async with TestClient(TestServer(app)) as client:
                    response = await client.post("/imprimante-api/account/reconnect")
                    self.assertEqual(response.status, 200)
                    self.assertTrue((await response.json())["ok"])
            self.assertEqual(account.post.await_count, 2)
            self.assertEqual(account.post.await_args_list[0].args[1], "/api/login")
            self.assertEqual(
                account.post.await_args_list[1].args[1], "/api/login/oauth/access_token"
            )
            self.assertEqual(account.path.stat().st_mode & 0o777, 0o600)

    async def test_http_configuration_associates_only_after_simulated_cloud_acceptance(self):
        """La route intégrée n’écrit les identifiants qu’après le parcours Anycubic simulé."""
        with tempfile.TemporaryDirectory() as tmp:
            root = pathlib.Path(tmp)
            account = AccountAuth(root / "private/anycubic-account", root / "private/session", root / "private/fallback")
            account.post = AsyncMock(
                side_effect=[
                    {"status": "ok", "data": "fixture-code"},
                    {"access_token": token(), "refresh_token": "fixture-refresh"},
                ]
            )
            owner = SimpleNamespace(account=account, session=object(), fleet_registry=None)
            registry = SimpleNamespace(resolve=AsyncMock(side_effect=AssertionError("aucune imprimante ne doit être exigée pour associer un compte")))
            app = web.Application(middlewares=[select_printer])
            app["printer_registry"] = registry
            app.router.add_post("/imprimante-api/account/configure", adapter.account_configure)
            with patch.object(adapter, "engine", owner), patch.dict(
                os.environ, {"ATELIER3D_INTEGRE": "1"}
            ):
                async with TestClient(TestServer(app)) as client:
                    response = await client.post(
                        "/imprimante-api/account/configure",
                        json={"email": "fixture@example.test", "password": "fixture-only"},
                    )
                    result = await response.json()
            self.assertEqual(response.status, 200)
            self.assertEqual(result, {"ok": True, "message": "Compte Anycubic associé."})
            self.assertNotIn("fixture-only", await response.text())
            self.assertEqual(account.credentials.stat().st_mode & 0o777, 0o600)
            self.assertEqual(account.post.await_count, 2)
            registry.resolve.assert_not_awaited()

    async def test_http_configuration_refusal_does_not_replace_existing_account(self):
        """Un refus du centre utilisateur garde les anciens identifiants et la session fonctionnelle."""
        with tempfile.TemporaryDirectory() as tmp:
            root = pathlib.Path(tmp)
            account = AccountAuth(root / "private/anycubic-account", root / "private/session", root / "private/fallback")
            account.credentials.parent.mkdir(parents=True)
            account.credentials.write_text(json.dumps({"email": "old@example.test", "password": "old-only"}))
            account.save({"access_token": token(), "refresh_token": "fixture-refresh"})
            before_credentials = account.credentials.read_bytes()
            before_session = account.path.read_bytes()
            account.post = AsyncMock(side_effect=AccountLoginRejected("fixture-secret-provider-message"))
            owner = SimpleNamespace(account=account, session=object(), fleet_registry=None)
            app = web.Application()
            app.router.add_post("/imprimante-api/account/configure", adapter.account_configure)
            with patch.object(adapter, "engine", owner), patch.dict(
                os.environ, {"ATELIER3D_INTEGRE": "1"}
            ):
                async with TestClient(TestServer(app)) as client:
                    response = await client.post(
                        "/imprimante-api/account/configure",
                        json={"email": "new@example.test", "password": "wrong-only"},
                    )
                    result = await response.json()
            self.assertEqual(response.status, 400)
            self.assertIn("identifiants", result["message"])
            self.assertNotIn("fixture-secret-provider", await response.text())
            self.assertEqual(account.credentials.read_bytes(), before_credentials)
            self.assertEqual(account.path.read_bytes(), before_session)


if __name__ == "__main__":
    unittest.main()
