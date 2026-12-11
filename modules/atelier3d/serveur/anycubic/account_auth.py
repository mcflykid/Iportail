# SPDX-License-Identifier: GPL-3.0-or-later
"""Connexion au centre utilisateur Anycubic par code d’autorisation lié à PKCE."""

from atelier.dossiers import StockageLectureSeule, donnees, verifier_ecriture
from atelier.identifiants_coffre import ConfirmationCompteIndeterminee
import aiohttp
import asyncio, base64, contextlib, hashlib, json, logging, math, os, pathlib, re, secrets, stat, time
from atelier.operational_logging import log_event

UC = "https://uc.makeronline.com"
CLIENT_ID = "b269a3136d26ac6488bb"
REDIRECT = "acnext://login"
RECONNECT_NOTICE = (
    "Renouvellement de la session Anycubic refusé. Reconnectez votre compte Anycubic."
)
MANUAL_RECONNECT_PAUSE = 30
_log = logging.getLogger("cloud_page.account")
_REASON_KEYS = ("error", "error_description", "code", "status", "message", "msg")
_OPAQUE = re.compile(r"[A-Za-z0-9_\-.+/=]{24,}")
_EMAIL = re.compile(r"[^\s@]+@[^\s@]+")


def claims(token):
    """Renvoie les claims JWT non vérifiés, ou {} si le jeton est illisible."""
    if not isinstance(token, str):
        return {}
    try:
        part = token.split(".")[1]
        data = json.loads(base64.urlsafe_b64decode(part + "=" * (-len(part) % 4)))
        return data if isinstance(data, dict) else {}
    except (ValueError, IndexError, TypeError):
        return {}


class AccountLoginRejected(RuntimeError):
    """Refus explicite du compte : une intervention est nécessaire avant un nouvel envoi du mot de passe."""


class AccountRefreshRejected(RuntimeError):
    """Session de renouvellement refusée explicitement ; une nouvelle connexion peut être nécessaire.

    `reason` résume le refus d'Anycubic (statut, code, message) sans jeton ni identifiant, pour le journal seulement.
    """

    def __init__(self, message, reason=""):
        """Garde le message neutre et la raison masquée, séparés."""
        super().__init__(message)
        self.reason = reason


class AccountAuth:
    """Gère la session du compte et son repli sur un jeton local privé."""

    def __init__(
        self,
        credentials=str(donnees("private/anycubic-account")),
        state=str(donnees("private/account-session.json")),
        fallback=str(donnees("private/anycubic-token")),
        coffre=None,
    ):
        """Charge les chemins privés des identifiants, de la session et du jeton de repli, sans connexion réseau."""
        self.credentials = pathlib.Path(credentials)
        self.coffre = coffre
        self.path = pathlib.Path(state)
        self.fallback = pathlib.Path(fallback)
        self.lock = asyncio.Lock()
        self.retry_after = 0
        self.state = {}
        self.retry_failures = 0
        self.credentials_revision = None
        self.login_blocked = False
        self.notice = None
        self.manual_attempt = None
        self.marqueur = self.path.with_name("compte-dissociation")
        if self.compte_autorise():
            with contextlib.suppress(OSError, ValueError):
                self.state = json.loads(self.path.read_text())

    def phase_dissociation(self):
        try:
            fd = os.open(self.marqueur, os.O_RDONLY | os.O_NOFOLLOW | os.O_NONBLOCK)
            with os.fdopen(fd, "rb") as marqueur:
                if not stat.S_ISREG(os.fstat(marqueur.fileno()).st_mode):
                    return b"indisponible"
                return marqueur.read(17)
        except FileNotFoundError:
            return None
        except OSError:
            return b"indisponible"

    def compte_autorise(self):
        phase = self.phase_dissociation()
        return phase is None or phase == (b"associe-coffre" if self.coffre is not None else b"associe-fichier")

    def valid(self, token, margin=300):
        """Teste identité et expiration finie avec une marge en secondes ; ne vérifie pas la signature et refuse un schéma illisible."""
        c = claims(token)
        expires = c.get("exp")
        subject = c.get("sub")
        return (
            c.get("iss") == UC
            and c.get("tokenType") == "access-token"
            and isinstance(subject, str)
            and bool(subject.strip())
            and isinstance(expires, (int, float))
            and not isinstance(expires, bool)
            and math.isfinite(expires)
            and expires > time.time() + margin
        )

    def save(self, data, *, nouveau_compte=False):
        """Persiste la session ; lève RuntimeError si le jeton est invalide ou change de compte."""
        if not self.valid(data.get("access_token", "")):
            raise RuntimeError("Jeton Anycubic non valide")
        if not nouveau_compte and self.state.get("access_token"):
            if claims(data["access_token"]).get("sub") != claims(self.state["access_token"]).get(
                "sub"
            ):
                raise RuntimeError("Compte Anycubic différent")
        value = {**data, "obtained_at": time.time()}
        if not nouveau_compte:
            try:
                verifier_ecriture()
            except StockageLectureSeule:
                # Le jeton renouvelé permet de poursuivre le suivi sans écrire sur le volume.
                self.state = value
                return
        self.path.parent.mkdir(parents=True, exist_ok=True, mode=0o700)
        os.chmod(self.path.parent, 0o700)
        self._ecrire_prive(self.path, json.dumps(value).encode())
        self.state = value

    def rejection(self, status, body):
        """Résume le refus d'Anycubic (statut HTTP, code, message) en masquant jetons, identifiants et adresses."""
        parts = [f"HTTP {status}"] if isinstance(status, int) else []
        if isinstance(body, dict):
            for key in _REASON_KEYS:
                value = body.get(key)
                if isinstance(value, (str, int, float)) and not isinstance(value, bool):
                    parts.append(f"{key}={str(value)[:200]}")
            if not parts:
                parts.append("champs reçus : " + ", ".join(sorted(str(k)[:40] for k in body)[:10]))
        text = "; ".join(parts) or "aucun détail reçu"
        # Les valeurs de session connues sont retirées même si le serveur les répète dans son message.
        for secret in (self.state.get("access_token"), self.state.get("refresh_token")):
            if isinstance(secret, str) and len(secret) >= 8:
                text = text.replace(secret, "[masqué]")
        return _EMAIL.sub("[masqué]", _OPAQUE.sub("[masqué]", text))

    async def post(self, session, path, *, data=None, params=None, body=None):
        """Renvoie le JSON du centre utilisateur ; lève RuntimeError si la connexion est refusée ou illisible."""
        async with session.post(
            UC + path,
            data=data,
            json=body,
            params=params,
            headers={"User-Agent": "Mozilla/5.0"},
            timeout=aiohttp.ClientTimeout(total=25),
            allow_redirects=False,
        ) as response:
            if response.status in (401, 403):
                if path == "/api/login":
                    raise AccountLoginRejected(
                        "Connexion Anycubic refusée : vérifiez les identifiants ou les contrôles du compte, puis mettez à jour la configuration."
                    )
                if path.endswith("/refresh_token"):
                    body = None
                    with contextlib.suppress(ValueError, aiohttp.ClientError):
                        body = await response.json()
                    raise AccountRefreshRejected(
                        "Renouvellement Anycubic refusé", self.rejection(response.status, body)
                    )
            try:
                result = await response.json()
            except (ValueError, aiohttp.ContentTypeError):
                raise RuntimeError("Réponse de connexion Anycubic illisible") from None
            if (
                response.status == 400
                and path.endswith("/refresh_token")
                and isinstance(result, dict)
                and result.get("error") == "invalid_grant"
            ):
                raise AccountRefreshRejected(
                    "Renouvellement Anycubic refusé", self.rejection(response.status, result)
                )
            if response.status != 200 or not isinstance(result, dict):
                raise RuntimeError("Connexion au compte Anycubic refusée")
            return result

    async def _login_result(self, session, c):
        """Échange un code PKCE et renvoie la session sans la persister."""
        verifier = secrets.token_urlsafe(48)
        challenge = (
            base64.urlsafe_b64encode(hashlib.sha256(verifier.encode()).digest())
            .decode()
            .rstrip("=")
        )
        params = {
            "clientId": CLIENT_ID,
            "responseType": "code",
            "redirectUri": REDIRECT,
            "type": "code",
            "scope": "read",
            "state": secrets.token_urlsafe(24),
            "code_challenge_method": "S256",
            "code_challenge": challenge,
        }
        response = await self.post(
            session,
            "/api/login",
            params=params,
            body={
                "application": "ac_slicer_next",
                "organization": "anycubic",
                "username": c["email"],
                "password": c["password"],
                "type": "code",
                "autoSignin": True,
            },
        )
        if response.get("status") in ("error", "fail", "failed"):
            raise AccountLoginRejected(
                "Connexion Anycubic refusée : vérifiez les identifiants ou les contrôles du compte, puis mettez à jour la configuration."
            )
        code = response.get("data")
        if (
            response.get("status") != "ok"
            or not isinstance(code, str)
            or not code
            or len(code) > 2048
        ):
            raise RuntimeError("Connexion au compte Anycubic refusée")
        result = await self.post(
            session,
            "/api/login/oauth/access_token",
            data={
                "grant_type": "authorization_code",
                "client_id": CLIENT_ID,
                "code": code,
                "code_verifier": verifier,
                "redirect_uri": REDIRECT,
            },
        )
        return result

    async def login(self, session):
        """Échange un code lié au vérificateur PKCE et persiste la session existante."""
        result = await self._login_result(session, json.loads(self._lire_identifiants()))
        self.save(result)

    def identifiants_disponibles(self):
        if not self.compte_autorise():
            return False
        if self.coffre is not None:
            return self.coffre.contenu is not None
        return self.credentials.is_file()

    def _lire_identifiants(self):
        if self.coffre is not None:
            if self.coffre.contenu is None:
                raise FileNotFoundError("Compte non associé.")
            return self.coffre.contenu
        return self.credentials.read_bytes()

    def _ecrire_identifiants(self, contenu):
        """Attend la confirmation du coffre, ou conserve la reprise du fichier historique."""
        if self.coffre is not None:
            self.coffre.ecrire(contenu)
            return
        dossier = self.credentials.parent
        dossier.mkdir(parents=True, exist_ok=True, mode=0o700)
        os.chmod(dossier, 0o700)
        self._ecrire_prive(self.credentials, contenu)

    async def configure(self, session, email, password, *, avant_enregistrement=None):
        """Vérifie un compte soumis, puis enregistre ses identifiants et jetons sans fuite ni écrasement sur refus."""
        if (
            not isinstance(email, str)
            or len(email) > 320
            or not _EMAIL.fullmatch(email.strip())
            or not isinstance(password, str)
            or not 1 <= len(password) <= 512
            or "\x00" in password
        ):
            raise ValueError("Adresse e-mail ou mot de passe invalide.")
        candidat = {"email": email.strip(), "password": password}
        contenu = (json.dumps(candidat, ensure_ascii=False, separators=(",", ":")) + "\n").encode()
        async with self.lock:
            maintenant = time.monotonic()
            if maintenant - (self.manual_attempt or -math.inf) < MANUAL_RECONNECT_PAUSE:
                raise ValueError("Une tentative vient d’avoir lieu. Patientez quelques secondes.")
            self.manual_attempt = maintenant
            try:
                resultat = await self._login_result(session, candidat)
                if not self.valid(resultat.get("access_token", "")):
                    raise RuntimeError("Jeton Anycubic non valide")
                # Autoriser ensemble l’association et sa restauration éventuelle.
                verifier_ecriture()
                ancien_etat = self.state.copy()
                ancien_fichier = self.path.read_bytes() if self.path.is_file() else None
                retablir = avant_enregistrement() if avant_enregistrement is not None else None
                try:
                    if self.coffre is None:
                        self.save(resultat, nouveau_compte=True)
                    else:
                        # Même si le lecteur s’arrête pendant l’écriture, sa relance ne doit pas
                        # associer l’ancienne session au compte désormais présent dans le coffre.
                        self.path.unlink(missing_ok=True)
                        if ancien_fichier is not None:
                            dossier = os.open(self.path.parent, os.O_RDONLY | os.O_DIRECTORY | os.O_NOFOLLOW)
                            try:
                                os.fsync(dossier)
                            finally:
                                os.close(dossier)
                        self.state = {}
                    self._ecrire_identifiants(contenu)
                except ConfirmationCompteIndeterminee:
                    raise
                except OSError:
                    if ancien_fichier is None:
                        self.path.unlink(missing_ok=True)
                        self.state = ancien_etat
                    else:
                        self._ecrire_prive(self.path, ancien_fichier)
                        self.state = ancien_etat
                    if retablir is not None:
                        retablir()
                    raise
                if self.coffre is not None:
                    self.save(resultat, nouveau_compte=True)
                self.credentials_revision = hashlib.sha256(contenu).digest()
                self.retry_succeeded()
            except AccountLoginRejected:
                raise ValueError(
                    "Anycubic a refusé la connexion. Vérifiez les identifiants ou les contrôles du compte."
                ) from None
            except (OSError, ValueError, RuntimeError, TimeoutError, aiohttp.ClientError):
                raise ValueError(
                    "La connexion Anycubic a échoué. Vérifiez la saisie et l’état du service, puis réessayez."
                ) from None

    @staticmethod
    def _ecrire_prive(path, contenu):
        """Remplace le fichier par une écriture privée, sans réutiliser un temporaire existant."""
        temporaire = path.with_name("." + path.name + "." + secrets.token_hex(8) + ".tmp")
        fd = os.open(temporaire, os.O_WRONLY | os.O_CREAT | os.O_EXCL, 0o600)
        try:
            with os.fdopen(fd, "wb") as fichier:
                fichier.write(contenu)
                fichier.flush()
                os.fsync(fichier.fileno())
            os.replace(temporaire, path)
        except BaseException:
            temporaire.unlink(missing_ok=True)
            raise
        # Le renommage est déjà effectif. Un volume qui refuse fsync sur un
        # répertoire ne doit pas faire passer l’écriture validée pour un échec.
        with contextlib.suppress(OSError):
            dossier = os.open(path.parent, os.O_RDONLY)
            try:
                os.fsync(dossier)
            finally:
                os.close(dossier)

    async def refresh(self, session):
        """Renouvelle et persiste la session, en conservant le refresh_token si le serveur l’omet."""
        result = await self.post(
            session,
            "/api/login/oauth/refresh_token",
            body={
                "grant_type": "refresh_token",
                "refresh_token": self.state["refresh_token"],
                "scope": "read",
                "client_id": CLIENT_ID,
            },
        )
        if (
            result.get("status") in ("error", "fail", "failed")
            or result.get("error") == "invalid_grant"
        ):
            raise AccountRefreshRejected(
                "Renouvellement Anycubic refusé", self.rejection(200, result)
            )
        if not result.get("refresh_token"):
            result["refresh_token"] = self.state["refresh_token"]
        self.save(result)

    async def renew(self, session, keep_valid=False):
        """Renouvelle la session ; un refresh refusé garde le jeton valide (keep_valid) ou retente la connexion avec les identifiants."""
        if not self.state.get("refresh_token"):
            return await self.login(session)
        try:
            return await self.refresh(session)
        except AccountRefreshRejected as error:
            log_event(
                _log,
                logging.WARNING,
                "account_refresh_refused",
                message="Renouvellement refusé par Anycubic : "
                + (error.reason or "aucun détail reçu"),
            )
            if keep_valid:
                # Le jeton d'accès sert encore : on retarde sans bloquer l'atelier.
                raise RuntimeError("Renouvellement différé") from None
            try:
                await self.login(session)
            except AccountLoginRejected:
                # Les identifiants sont refusés à leur tour : seul le propriétaire peut reconnecter.
                raise AccountRefreshRejected("Renouvellement Anycubic refusé") from None

    def check_retry(self):
        """Réarme après changement de configuration ; refuse sans réseau un compte bloqué ou un délai non écoulé."""
        revision = hashlib.sha256(self._lire_identifiants()).digest()
        if revision != self.credentials_revision:
            self.credentials_revision = revision
            self.login_blocked = False
            self.retry_after = 0
            self.retry_failures = 0
            self.notice = None
        if self.login_blocked:
            raise AccountLoginRejected(self.notice)
        if time.time() < self.retry_after:
            raise RuntimeError("Connexion Anycubic en attente après un échec temporaire")

    def retry_failed(self, error):
        """Stoppe sur refus explicite ; les pannes temporaires suivent un délai de 30 secondes à 30 minutes."""
        if isinstance(error, (AccountLoginRejected, AccountRefreshRejected)):
            self.login_blocked = True
            self.notice = (
                RECONNECT_NOTICE if isinstance(error, AccountRefreshRejected) else str(error)
            )
        else:
            self.retry_failures = min(self.retry_failures + 1, 7)
            self.retry_after = time.time() + min(1800, 30 * 2 ** (self.retry_failures - 1))
            self.notice = (
                "Connexion Anycubic temporairement indisponible. Nouvelle tentative différée."
            )

    def retry_succeeded(self):
        """Efface les délais et avertissements après une session obtenue avec succès."""
        self.retry_after = 0
        self.retry_failures = 0
        self.login_blocked = False
        self.notice = None

    def slicer_token(self):
        """Prend la dernière écriture valide entre le dépôt du lecteur isolé et le jeton historique."""
        if self.phase_dissociation() is not None:
            return ""
        watched = self.fallback.parent / "slicer-token" / "anycubic-token"
        sources = [
            path for path in (self.fallback, watched) if path.is_file() and path.stat().st_size
        ]
        if not sources:
            return ""
        return max(sources, key=lambda path: path.stat().st_mtime_ns).read_text().strip()

    async def token(self, session):
        """Renvoie un jeton utilisable ; lève RuntimeError si aucun repli valide ne survit à l’échec."""
        async with self.lock:
            if not self.identifiants_disponibles():
                return self.slicer_token()
            token = self.state.get("access_token", "")
            current = self.valid(token)
            try:
                self.check_retry()
            except AccountLoginRejected:
                raise
            except RuntimeError:
                if current:
                    return token
                raise
            # Le jeton de renouvellement expire avant le jeton d’accès : le renouveler chaque semaine.
            due = not current or time.time() - self.state.get("obtained_at", 0) > 7 * 86400
            if not due:
                return token
            try:
                await self.renew(session, keep_valid=current)
                self.retry_succeeded()
                return self.state["access_token"]
            except (
                OSError,
                ValueError,
                RuntimeError,
                TimeoutError,
                aiohttp.ClientError,
            ) as error:
                self.retry_failed(error)
                if current and not self.login_blocked:
                    return token
                raise RuntimeError(self.notice) from None

    async def renew_after_rejection(self, session):
        """Renvoie un nouveau jeton après un refus explicite ; lève RuntimeError si le renouvellement échoue."""
        async with self.lock:
            if not self.identifiants_disponibles():
                token = self.slicer_token()
                if not token:
                    raise RuntimeError(
                        "Token absent. Reconnectez le slicer puis relancez la récupération locale."
                    )
                return token
            self.check_retry()
            try:
                await self.renew(session)
                self.retry_succeeded()
                return self.state["access_token"]
            except (
                OSError,
                ValueError,
                RuntimeError,
                TimeoutError,
                aiohttp.ClientError,
            ) as error:
                self.retry_failed(error)
                raise RuntimeError(self.notice) from None

    async def reconnect(self, session):
        """Relance la connexion avec les identifiants enregistrés ; lève ValueError (message sûr) si impossible ou si la dernière tentative est trop proche."""
        async with self.lock:
            if not self.identifiants_disponibles():
                raise ValueError(
                    "Aucun compte Anycubic enregistré : la connexion passe par le jeton du logiciel de découpe."
                )
            if time.monotonic() - (self.manual_attempt or -math.inf) < MANUAL_RECONNECT_PAUSE:
                raise ValueError(
                    "Une tentative vient d’avoir lieu. Patientez quelques secondes avant de réessayer."
                )
            self.manual_attempt = time.monotonic()
            self.retry_succeeded()
            try:
                await self.login(session)
            except (
                OSError,
                ValueError,
                RuntimeError,
                TimeoutError,
                aiohttp.ClientError,
            ) as error:
                self.retry_failed(error)
                raise ValueError(self.notice) from None
            self.retry_succeeded()
