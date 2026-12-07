"""Messages des erreurs de transport, de décodage et de protocole constructeur."""
from __future__ import annotations


class ErrorsMQTTClient:
    """Messages de configuration et d’authentification du client MQTT."""
    client_id_missing_email = str(
        "Unable to build mqtt_client_id, missing user email."
    )
    pub_key_invalid = str(
        "Invalid Anycubic public key for MQTT signing."
    )
    cert_missing = str(
        "Unable to load MQTT Certificate, path does not exist."
    )
    cert_ca_missing = str(
        "Unable to load MQTT CA Certificate, path does not exist."
    )
    connect_client_missing = str(
        "Unexpected error in mqtt_on_connect, missing client."
    )
    sub_printer_status_client_missing = str(
        "Unexpected error in mqtt_subscribe_printer_status, missing client."
    )
    sub_printer_key_missing = str(
        "Unexpected error in mqtt_add_subscribed_printer, missing printer key."
    )


class ErrorsAPIParsing:
    """Messages de réponses HTTP ou de stockage distant inexploitables."""
    api_error_rate_limited = str(
        "Unexpected response for login, rate limited?"
    )
    api_error_server_maintenance = str(
        "Unexpected error parsing Anycubic response, server maintenance?"
    )
    api_error_user_server_maintenance = str(
        "Unexpected error retrieving user info, server maintenance?"
    )
    api_error_aws = str(
        "Unexpected error parsing AWS response: {0}"
    )


class ErrorsAuth:
    """Messages d’authentification absente, invalide ou refusée."""
    missing_auth = str(
        "Cannot authenticate, anycubic_auth object is missing."
    )
    set_auth_missing_token = str(
        "Must supply token or access_token"
    )
    missing_auth_token = str(
        "Missing auth token."
    )
    user_id_md5_tuple_missing_id = str(
        "Unable to build user_id_md5_tuple, missing user id."
    )
    access_token_login_failed = str(
        "Failed to login with access_token, server message: {0}"
    )


class ErrorsAuthTokenExpired:
    """Messages d’expiration des jetons cloud."""
    invalid_credentials = str(
        "Invalid credentials."
    )
