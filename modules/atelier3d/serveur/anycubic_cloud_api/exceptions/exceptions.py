"""Exceptions spécialisées du client Anycubic embarqué."""
from __future__ import annotations


class AnycubicAPIError(Exception):
    """Erreur de base des échanges et commandes du client Anycubic."""
    pass


class AnycubicAuthTokensExpired(AnycubicAPIError):
    """Session cloud refusée à cause de jetons absents ou expirés."""
    pass


class AnycubicAPIParsingError(AnycubicAPIError):
    """Réponse HTTP ou stockage distant inexploitable par le client."""
    pass


class AnycubicAuthError(AnycubicAPIError):
    """Authentification absente ou refusée par le protocole constructeur."""
    pass


class AnycubicMQTTClientError(AnycubicAPIError):
    """Configuration, certificat ou identité empêchant le client MQTT de fonctionner."""
    pass
