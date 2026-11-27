"""Authentifie les appels Node vers le serveur Python intégré, sans secret navigateur."""
import hashlib
import hmac
import re
import time


class InternalGateway:
    """Vérifie des preuves HMAC courtes, liées à une requête et non réutilisables."""

    def __init__(self, secret, *, clock=time.time):
        if not isinstance(secret, str) or not re.fullmatch(r"[0-9a-f]{64}", secret):
            raise ValueError("Preuve interne indisponible.")
        self.secret = bytes.fromhex(secret)
        self.clock = clock
        self.used = {}

    @staticmethod
    def sign(secret, method, path, timestamp, nonce, session_id=""):
        """Construit la preuve ; réservée au processus Node et aux tests locaux."""
        payload = f"{timestamp}\n{nonce}\n{method}\n{path}\n{session_id}".encode()
        signature = hmac.new(bytes.fromhex(secret), payload, hashlib.sha256).hexdigest()
        return f"{timestamp}.{nonce}.{signature}"

    def verify(self, method, path, proof, session_id=""):
        """Accepte une fois une preuve récente de la requête exacte."""
        if not isinstance(proof, str) or not isinstance(session_id, str):
            return False
        if session_id and not re.fullmatch(r"[a-f0-9]{64}", session_id):
            return False
        match = re.fullmatch(r"([0-9]{1,12})\.([0-9a-f]{32})\.([0-9a-f]{64})", proof)
        if not match:
            return False
        timestamp, nonce, signature = match.groups()
        now = int(self.clock())
        stamp = int(timestamp)
        if abs(now - stamp) > 30:
            return False
        self.used = {key: expiration for key, expiration in self.used.items() if expiration > now}
        if nonce in self.used or len(self.used) >= 4096:
            return False
        payload = f"{timestamp}\n{nonce}\n{method}\n{path}\n{session_id}".encode()
        attendu = hmac.new(self.secret, payload, hashlib.sha256).hexdigest()
        if not hmac.compare_digest(attendu, signature):
            return False
        self.used[nonce] = now + 30
        return True
