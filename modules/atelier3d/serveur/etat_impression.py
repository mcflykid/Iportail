# SPDX-License-Identifier: GPL-3.0-or-later
"""États d'impression connus dans les rapports Anycubic."""
import re
from datetime import datetime

PHASES_HTTP = {
    1: "en_cours",
    2: "terminee",
    3: "arretee",
    4: "telechargement",
    5: "verification",
    6: "prechauffage",
    7: "tranchage",
    9: "nivellement",
}
PHASES_MQTT = {
    ("start", "downloading"): "telechargement",
    ("start", "checking"): "verification",
    ("start", "preheating"): "prechauffage",
    ("start", "nozzle_purging"): "preparation",
    ("start", "nozzle_heating"): "prechauffage",
    ("start", "hotbed_heating"): "prechauffage",
    ("start", "nozzle_wiping"): "preparation",
    ("start", "auto_leveling"): "nivellement",
    ("start", "z_offset_calibrating"): "nivellement",
    ("start", "printing"): "en_cours",
    ("start", "finished"): "terminee",
    ("pause", "pausing"): "pause_en_cours",
    ("pause", "paused"): "en_pause",
    ("resume", "resuming"): "reprise_en_cours",
    ("resume", "resumed"): "en_cours",
    ("start", "stopping"): "arret_en_cours",
    ("stop", "stopping"): "arret_en_cours",
    ("start", "stoped"): "arretee",
    ("stop", "stoped"): "arretee",
}
TERMINAUX = {"terminee", "arretee"}
PHASES_ACTIVES = (set(PHASES_HTTP.values()) | set(PHASES_MQTT.values())) - TERMINAUX - {"en_pause"}


def identifiant_tache(valeur):
    if isinstance(valeur, str) and re.fullmatch(r"[1-9][0-9]{0,15}", valeur):
        valeur = int(valeur)
    return valeur if type(valeur) is int and 0 < valeur < 2**53 else None


class EtatImpression:
    def __init__(self):
        self.projet = None
        self.phase_mqtt = None
        self.projet_termine = None

    def cloud(self, statut, projet, phase_http, instant):
        if statut not in ("en_cours", "en_pause"):
            self.projet = None
            self.phase_mqtt = None
            return statut
        # Le catalogue ne fournit pas de projet. Un relevé partiel ne doit
        # effacer ni la phase détaillée ni l’association MQTT existante.
        if projet is None and self.projet is not None:
            if statut != "en_pause":
                return None
            projet = self.projet
        if projet is None:
            return statut
        if projet != self.projet:
            self.projet = projet
            self.phase_mqtt = None
        if projet == self.projet_termine:
            return PHASES_HTTP.get(phase_http) if PHASES_HTTP.get(phase_http) in TERMINAUX else None
        if self.phase_mqtt:
            age = datetime.fromisoformat(instant) - datetime.fromisoformat(self.phase_mqtt)
            if age.total_seconds() < 60:
                return None  # Garder le relevé MQTT avec sa provenance et son heure.
        phase = PHASES_HTTP.get(phase_http, statut)
        if phase in TERMINAUX:
            self.projet_termine = projet
            return phase
        return statut if statut == "en_pause" else phase

    def mqtt(self, action, etat, projet, instant):
        if self.projet is None or projet != self.projet or projet == self.projet_termine:
            return None
        phase = PHASES_MQTT.get((action, etat))
        if phase:
            self.phase_mqtt = instant
            if phase in TERMINAUX:
                self.projet_termine = projet
        return phase
