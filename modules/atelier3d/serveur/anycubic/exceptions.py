"""Exceptions propres à l'atelier, construites sur celles de la bibliothèque amont laissée intacte."""

from __future__ import annotations

from anycubic_cloud_api.exceptions.exceptions import (
    AnycubicAPIError,
    AnycubicAPIParsingError,
    AnycubicMQTTUnknownUpdate,
)


class AnycubicOrderRefused(AnycubicAPIError):
    """Identifie un refus codé sans exposer le texte brut de la réponse distante."""

    def __init__(self, code: str) -> None:
        """Conserve le code constructeur déjà validé par l’adaptateur HTTP."""
        self.code = code
        super().__init__("Ordre refusé par Anycubic.")


class AnycubicSlicerNotReady(AnycubicAPIError):
    """Refus explicite « No slicer found », identifiable lors d’une demande d’ordre (#492)."""

    SERVER_MESSAGE = "No slicer found"


class AnycubicCloudFileNotReady(AnycubicAPIError):
    """L’envoi Cloud a réussi, mais l’ordre d’impression n’a pas été demandé."""

    def __init__(self) -> None:
        """Invite à vérifier les fichiers Cloud avant tout nouvel envoi."""
        super().__init__(
            "Le fichier a été transféré dans le Cloud. Le lancement n’a pas été demandé. "
            "Vérifiez les fichiers Cloud avant tout nouvel envoi."
        )


class AnycubicCameraSessionError(AnycubicAPIParsingError):
    """Diagnostic caméra borné à des raisons connues, sans conserver la réponse ni ses secrets."""

    MESSAGES = {
        "missing_credentials": "La réponse cloud ne contient pas les identifiants Agora nécessaires à la vidéo.",
        "invalid_format": "Le cloud a renvoyé une session caméra de format invalide.",
        "unsupported_transport": "Cette caméra utilise un transport vidéo non pris en charge par l’atelier (KVS).",
    }

    def __init__(self, reason: str) -> None:
        """Conserve seulement une raison autorisée ; une valeur inconnue devient un format invalide."""
        self.reason = reason if reason in self.MESSAGES else "invalid_format"
        super().__init__(self.MESSAGES[self.reason])


class AnycubicMQTTUnknownType(AnycubicMQTTUnknownUpdate):
    """Type de rapport inconnu, distinct d’une action inconnue d’un type déjà pris en charge."""

    pass
