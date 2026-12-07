"""Hôte et racines des sujets MQTT du protocole Anycubic."""
MQTT_HOST = "mqtt-universe.anycubic.com"
MQTT_PORT = 8883

MQTT_TOPIC_PREFIX = "anycubic/anycubicCloud/v1"
MQTT_ROOT_TOPIC_PLUS = f"{MQTT_TOPIC_PREFIX}/+/public/"
MQTT_ROOT_TOPIC_PRINTER = f"{MQTT_TOPIC_PREFIX}/printer/app/"
# Slicer MQTT topics seem to use /pc/ instead of /app/
