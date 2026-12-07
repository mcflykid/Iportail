"""Conversions de formats constructeur, identifiants et chemins des certificats MQTT."""
from __future__ import annotations

import hashlib
import struct
import uuid
from os import path

ALPHANUMERIC_CHARS: str = "0123456789abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ"

def base_62_encode_int(num: int) -> str:
    """Renvoie l’encodage constructeur sur onze caractères utilisé pour les nonces Android."""
    rounds = 11
    enc_arr = list(['0' for x in range(rounds)])
    while num != -1 and num != 0:
        rounds -= 1
        enc_arr[rounds] = ALPHANUMERIC_CHARS[(61 & num)]
        num = num >> 6
    return "".join(enc_arr)


def generate_fake_device_id() -> str:
    """Renvoie un identifiant synthétique de client sur trente-trois caractères."""
    return (uuid.uuid1().hex + uuid.uuid1().hex)[:33]


def get_msb_and_lsb_from_bytes(input_bytes: bytes) -> tuple[int, int]:
    """Renvoie deux entiers signés big-endian ; input_bytes doit contenir seize octets, sinon struct.error."""
    return struct.unpack(">qq", input_bytes)


def generate_android_app_nonce() -> str:
    """Renvoie un nonce au format attendu par le client Android constructeur."""
    nonce = uuid.uuid1()
    msb, lsb = get_msb_and_lsb_from_bytes(nonce.bytes)
    return base_62_encode_int(msb) + base_62_encode_int(lsb)


def generate_web_nonce() -> str:
    """Renvoie un UUID textuel au format du client web constructeur."""
    return str(uuid.uuid1())


def md5_hex_of_string(
    input_string: str,
) -> str:
    """Renvoie le MD5 hexadécimal UTF-8 exigé par les signatures constructeur."""
    return hashlib.md5(input_string.encode('utf-8')).hexdigest().lower()


def get_ssl_cert_directory() -> str:
    """Renvoie ANYCUBIC_MQTT_DIR ou le dossier resources de la bibliothèque embarquée."""
    library_root = path.dirname(path.dirname(__file__))

    if 'anycubic_cloud_api' not in library_root:
        library_root = path.join(library_root, 'anycubic_cloud_api')

    ssl_root = __import__('os').environ.get('ANYCUBIC_MQTT_DIR', path.join(library_root, 'resources'))

    return ssl_root


def get_mqtt_ssl_path_ca(
    ssl_root: str,
) -> str:
    """Renvoie le chemin du certificat d’autorité, avec le nom de fichier historique mqqt."""
    return path.join(ssl_root, 'anycubic_mqqt_tls_ca.crt')


def get_mqtt_ssl_path_cert(
    ssl_root: str,
) -> str:
    """Renvoie le chemin du certificat client, avec le nom de fichier historique mqqt."""
    return path.join(ssl_root, 'anycubic_mqqt_tls_client.crt')


def get_mqtt_ssl_path_key(
    ssl_root: str,
) -> str:
    """Renvoie le chemin de la clé privée client, avec le nom de fichier historique mqqt."""
    return path.join(ssl_root, 'anycubic_mqqt_tls_client.key')
