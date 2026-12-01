"""Chargement des secrets constructeur depuis les fichiers privés d’exécution."""

from atelier.dossiers import donnees
import json
import os
from pathlib import Path

_secret = ""


def secret_client():
    return _secret


def load_vendor_config():
    """Charge le secret client et le dossier MQTT à l’exécution ; propage les erreurs de lecture ou de JSON."""
    global _secret
    _secret = ""
    file = Path(
        os.environ.get("ANYCUBIC_CLIENT_FILE", str(donnees("private/vendor/client.json")))
    )
    if file.is_file():
        with file.open("rb") as profil:
            brut = profil.read(64 * 1024 + 1)
        if len(brut) > 64 * 1024:
            raise ValueError("Profil client invalide")
        valeur = json.loads(brut).get("app_secret")
        if valeur:
            if not isinstance(valeur, str) or len(valeur) > 4096:
                raise ValueError("Profil client invalide")
            _secret = valeur
    os.environ.setdefault("ANYCUBIC_MQTT_DIR", str(donnees("private/vendor/mqtt")))
    return bool(_secret)
