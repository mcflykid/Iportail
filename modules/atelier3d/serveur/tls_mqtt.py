"""Contexte TLS du broker MQTT constructeur : CA épinglée, certificat client et contrôle du nom d’hôte."""

import ssl

from anycubic_cloud_api.helpers.helpers import (
    get_ssl_cert_directory, get_mqtt_ssl_path_ca, get_mqtt_ssl_path_cert, get_mqtt_ssl_path_key,
)


def contexte_tls():
    """Compatibilité avec les signatures historiques, avec CA constructeur et contrôle du nom."""
    racine = get_ssl_cert_directory()
    ctx = ssl.SSLContext(ssl.PROTOCOL_TLS_CLIENT)
    ctx.minimum_version = ssl.TLSVersion.TLSv1_2
    # Le broker et le client historique présentent des certificats signés en SHA-1.
    ctx.set_ciphers("DEFAULT:!aNULL:!eNULL:!PSK:!SRP:@SECLEVEL=0")
    ctx.load_cert_chain(get_mqtt_ssl_path_cert(racine), get_mqtt_ssl_path_key(racine))
    ctx.load_verify_locations(get_mqtt_ssl_path_ca(racine))
    return ctx
