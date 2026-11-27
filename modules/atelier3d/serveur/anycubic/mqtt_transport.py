"""Client MQTT propre à l'atelier : compteurs de diagnostic et journaux sans contenu, hors de la bibliothèque amont."""

from __future__ import annotations

import asyncio
import hashlib
import json
from typing import TYPE_CHECKING, Any

from paho.mqtt import client as mqtt_client

from anycubic.exceptions import AnycubicMQTTUnknownType
from anycubic.printer_capture import PrinterCapture, mqtt_kind
from anycubic_cloud_api.api.mqtt import AnycubicMQTTAPI
from anycubic_cloud_api.data_models.consumable import AnycubicConsumableData
from anycubic_cloud_api.exceptions.error_strings import ErrorsMQTTClient
from anycubic_cloud_api.exceptions.exceptions import (
    AnycubicMQTTClientError,
    AnycubicMQTTUnhandledData,
    AnycubicMQTTUnknownUpdate,
)
from anycubic_cloud_api.helpers.helpers import get_part_from_mqtt_topic

if TYPE_CHECKING:
    from anycubic_cloud_api.data_models.printer import AnycubicPrinter


class CloudMQTTTransport(AnycubicMQTTAPI):
    """Reprend telles quelles nos versions des méthodes MQTT de l'amont ; insérée dans CloudPageAPI avant la bibliothèque."""

    __slots__ = (
        "_mqtt_diagnostics",
        "_mqtt_unknown_type_hashes",
        "printer_capture",
    )

    def __init__(self, *args: Any, **kwargs: Any) -> None:
        """Prépare les compteurs de diagnostic, puis laisse l'amont préparer le client et ses rappels."""
        self._mqtt_diagnostics = {
            "unknown_reports": 0,
            "unknown_types": 0,
            "unhandled_reports": 0,
            "decode_errors": 0,
            "processing_errors": 0,
            "unknown_types_capped": False,
        }
        self._mqtt_unknown_type_hashes: set[bytes] = set()
        # Une seule capture par compte : le client MQTT et la session HTTP sont communs aux imprimantes.
        self.printer_capture = PrinterCapture()
        super().__init__(*args, **kwargs)

    @property
    def mqtt_diagnostics(self) -> dict[str, int | bool]:
        """Renvoie seulement les compteurs du compte ; les types distincts sont bornés à 256 et jamais publiés."""
        return dict(self._mqtt_diagnostics)

    def _count_unknown_type(self, value: Any) -> None:
        """Un haché interne borne la mémoire sans conserver un nom de type potentiellement privé."""
        label = value if isinstance(value, str) else type(value).__name__
        digest = hashlib.sha256(label[:4096].encode("utf-8", errors="replace")).digest()
        if digest not in self._mqtt_unknown_type_hashes:
            if len(self._mqtt_unknown_type_hashes) < 256:
                self._mqtt_unknown_type_hashes.add(digest)
            else:
                self._mqtt_diagnostics["unknown_types_capped"] = True
        self._mqtt_diagnostics["unknown_types"] = len(self._mqtt_unknown_type_hashes)

    def _mqtt_message_router(self, message: mqtt_client.MQTTMessage) -> None:
        """Route les rapports reconnus ; les diagnostics ne contiennent jamais topic, payload ou exception brute."""
        try:
            topic = str(message.topic)
            payload = json.loads(message.payload.decode("utf-8"))
            if not isinstance(payload, dict):
                raise ValueError("object_required")
        except Exception:
            self._mqtt_diagnostics["decode_errors"] += 1
            self._log_to_warn("Rapport MQTT illisible ; contenu masqué")
            return

        if self._mqtt_topic_is_user_topic(topic):
            self._log_to_debug("Rapport MQTT de compte reçu ; contenu masqué")
            return
        printer = self._mqtt_subscribed_printers.get(get_part_from_mqtt_topic(topic, 6))
        if printer is None:
            return
        # Capturée avant le filtre : une réponse sans type reste utile pour prouver un format.
        self.printer_capture.record(getattr(printer, "id", None), "mqtt", mqtt_kind(topic), payload)
        if get_part_from_mqtt_topic(topic, 7) == "response" and not any(
            payload.get(k) for k in ["type", "action", "state"]
        ):
            return
        printer_was_available = printer.is_available
        processed = False
        try:
            printer.process_mqtt_update(topic, AnycubicConsumableData(payload))
            processed = True
        except AnycubicMQTTUnhandledData:
            # Les champs reconnus ont été appliqués ; les champs supplémentaires ne deviennent pas des réglages.
            processed = True
            self._mqtt_diagnostics["unhandled_reports"] += 1
            self._log_to_warn("Rapport MQTT reconnu avec champs non exploités ; contenu masqué")
        except AnycubicMQTTUnknownType:
            self._mqtt_diagnostics["unknown_reports"] += 1
            self._count_unknown_type(payload.get("type"))
            self._log_to_warn("Type de rapport MQTT inconnu ; contenu masqué")
        except AnycubicMQTTUnknownUpdate:
            self._mqtt_diagnostics["unknown_reports"] += 1
            self._log_to_warn("Action ou état MQTT inconnu ; contenu masqué")
        except Exception as error:
            self._mqtt_diagnostics["processing_errors"] += 1
            self._log_to_error(f"Rapport MQTT non traité ({type(error).__name__}) ; contenu masqué")

        if processed:
            try:
                if self._mqtt_callback_printer_update:
                    self._mqtt_callback_printer_update()
                if self._mqtt_callback_printer_busy and printer_was_available and printer.is_busy:
                    self._mqtt_callback_printer_busy()
            except Exception as error:
                self._log_to_error(
                    f"Rappel MQTT en échec ({type(error).__name__}) ; détails masqués"
                )
        if self._mqtt_log_all_messages:
            self._log_to_debug("Rapport MQTT traité ; contenu et références masqués")

    def _mqtt_on_message(
        self,
        client: mqtt_client.Client,
        userdata: Any,
        message: mqtt_client.MQTTMessage,
    ) -> None:
        """Compte une erreur de routage sans journaliser le message ni la pile d'appels."""
        try:
            self._mqtt_message_router(message)
        except Exception as error:
            self._mqtt_diagnostics["processing_errors"] += 1
            self._log_to_error(f"Routage MQTT en échec ({type(error).__name__}) ; détails masqués")
            return

    def _mqtt_on_connect(
        self,
        client: mqtt_client.Client,
        userdata: Any,
        flags: dict[str, Any],
        rc: int,
        properties: Any = None,
    ) -> None:
        """S'abonne au compte et aux machines suivies sans journaliser les sujets, qui contiennent des identifiants."""
        if rc == 0:
            if self._mqtt_connected is None:
                self._mqtt_connected = asyncio.Event()

            self._log_to_debug("Anycubic MQTT Connected.")

            if not self._mqtt_client:
                raise AnycubicMQTTClientError(ErrorsMQTTClient.connect_client_missing)

            for sub in self._build_mqtt_user_subscription():
                self._log_to_debug("Abonnement MQTT aux rapports de compte")
                self._mqtt_client.subscribe(sub)

            # Le registre peut ajouter une machine pendant le rappel de connexion ; figer l’itération.
            for _printer_id, printer in list(self._mqtt_subscribed_printers.items()):
                self._mqtt_subscribe_printer_status(printer)

            self._log_to_debug("Anycubic MQTT Subscribed.")

            if self._mqtt_callback_subscribed:
                self._mqtt_callback_subscribed()
        else:
            self._log_to_warn(f"Anycubic MQTT Failed to connect, return code {rc}")

    def _mqtt_subscribe_printer_status(self, printer: AnycubicPrinter) -> None:
        """Abonne les sujets d'une machine sans les journaliser."""
        if not self._mqtt_client:
            raise AnycubicMQTTClientError(ErrorsMQTTClient.sub_printer_status_client_missing)
        for sub in self._build_mqtt_printer_subscription(printer):
            self._log_to_debug("Abonnement MQTT aux rapports d’une machine")
            self._mqtt_client.subscribe(sub)

    def mqtt_unsubscribe_printer_status(self, printer: AnycubicPrinter) -> None:
        """Retire la machine du suivi local puis désabonne ses sujets MQTT, sans les journaliser."""
        if printer.key in self._mqtt_subscribed_printers:
            if self._mqtt_client is not None:
                for sub in self._build_mqtt_printer_subscription(printer):
                    self._log_to_debug("Retrait d’un abonnement MQTT de machine")
                    self._mqtt_client.unsubscribe(sub)

            del self._mqtt_subscribed_printers[printer.key]
