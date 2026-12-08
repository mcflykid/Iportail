# SPDX-License-Identifier: GPL-3.0-or-later
"""Constats de diagnostic : incohérences relevées dans l’état du suivi, en codes stables et en lecture seule.

La démarche (des codes stables, expliqués par l’interface) vient de l’ancienne application autonome
du même auteur (GPL-3.0-or-later). Les règles sont réécrites pour les relevés d’Iportail.
"""

import math

# Une lecture Cloud toutes les 60 s, plus une marge : le silence entre deux lectures normales n’est pas une panne.
SEUIL_CLOUD_S = 150
# Au-delà de deux minutes d’écart, les certificats et les jetons horodatés risquent d’être refusés.
SEUIL_HORLOGE_S = 120
CODES = ("cloud_ancien", "mqtt_muet", "mqtt_indisponible", "horloge_decalee")


def ecart_horloge(horodatage, recu_a):
    """Écart entre l’horodatage d’un rapport MQTT et l’heure de réception, en secondes.

    Distingue secondes et millisecondes ; renvoie None pour une valeur hors plage 2000-2100."""
    if type(horodatage) not in (int, float) or not 946684800 <= horodatage <= 4102444800000:
        return None
    secondes = horodatage / 1000 if horodatage > 4102444800 else horodatage
    ecart = secondes - recu_a
    return round(ecart, 3) if math.isfinite(ecart) else None


def constats(*, etat, age_cloud_s, flux_mqtt, ecart_horloge_s):
    """Retourne les codes des incohérences ; chacun est expliqué côté interface."""
    lecture_possible = etat in ("disponible", "detail_indisponible")
    trouves = []
    if lecture_possible and type(age_cloud_s) in (int, float) and age_cloud_s > SEUIL_CLOUD_S:
        trouves.append("cloud_ancien")
    if flux_mqtt == "muet":
        trouves.append("mqtt_muet")
    elif lecture_possible and flux_mqtt == "indisponible":
        trouves.append("mqtt_indisponible")
    if (type(ecart_horloge_s) in (int, float) and math.isfinite(ecart_horloge_s)
            and abs(ecart_horloge_s) > SEUIL_HORLOGE_S):
        trouves.append("horloge_decalee")
    return trouves
