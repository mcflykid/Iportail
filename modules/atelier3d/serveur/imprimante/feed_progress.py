"""Suivi d’un chargement ou d’un retrait de filament ACE lancé depuis l’atelier (#556).

Ce module ne lit que ce qui est prouvé ou relevé tel quel :
- l’envoi de l’ordre 1208 accepté par le cloud ;
- l’état « occupée » puis « au repos » de la machine (rapport `status/workReport`, vu pendant
  l’essai C4 du 15 novembre 2026, docs/protocole/QUALIFICATION-S1.md) ;
- les rapports `multiColorBox/feedFilament`, gardés bruts : la signification des valeurs de
  `feed_status.current_status` (préchauffage, alimentation…) n’est pas prouvée sur la S1 ;
- le code d’erreur machine (10000 à 19999), selon la règle de l’atelier officiel
  (docs/protocole/REFERENCE-ATELIER-OFFICIEL.md, « Alertes d’erreur machine »).

Rien n’est envoyé à Anycubic ici ; le module sert aussi à refuser un nouvel envoi tant que la
machine est occupée par l’opération précédente.
"""

import re
import time

from imprimante.machine_errors import machine_error_code
from imprimante.printer_values import now

# Délai laissé à la machine pour se dire occupée après l’envoi. Pendant ce délai, un nouvel
# envoi est refusé ; sans réaction au-delà, l’opération est « sans effet constaté » (essai C4,
# 23:32 : un ordre accepté par le cloud n’a rien déclenché, le même ordre a marché une minute après).
REACTION_SECONDS = 60
# Durée après le dernier « occupée » reçu au-delà de laquelle l’opération ne bloque plus un renvoi,
# même sans rapport « au repos » (perdu pendant une coupure MQTT, machine silencieuse ensuite).
# Essai C4 : retrait occupé 2 min (23:28 à 23:30), chargement complet 4 min (23:33 à 23:37) ;
# la borne en laisse plus du triple. Le serveur vérifie toujours l’état courant de la machine.
RUNNING_SECONDS = 15 * 60
# Nombre de rapports bruts gardés pour une opération.
MAX_REPORTS = 8
# Plafond de consigne de buse accepté par l’atelier (ordres de température, printer_commands.py).
NOZZLE_TARGET_MAX = 320
_REPORT_WORD = re.compile(r"[A-Za-z][A-Za-z0-9_]{0,39}")
_FEED_FIELDS = ("type", "current_status", "code", "slot_index")


def _small_int(value):
    """Garde un entier lu tel quel, sinon None (un booléen n’est pas un entier ici)."""
    return value if type(value) is int and -1_000_000 < value < 1_000_000 else None


def _report_word(value):
    """Garde un état de rapport court et sans donnée privée, sinon une chaîne vide."""
    return value if isinstance(value, str) and _REPORT_WORD.fullmatch(value) else ""


def machine_busy(printer):
    """Renvoie True si la machine est occupée, False si elle est au repos, None si l’état est inconnu."""
    try:
        if printer.is_busy is True:
            return True
        if printer.is_available is True:
            return False
    except AttributeError:
        pass
    return None


class FeedProgress:
    """Retient la dernière opération de chargement ou de retrait et ce que la machine en a dit."""

    def __init__(self, clock=time.monotonic):
        """Commence sans opération ; l’horloge est remplaçable pour les tests."""
        self.clock = clock
        self.printer = None
        self.current = None

    def follow(self, printer):
        """Oublie l’opération quand l’imprimante suivie change : elle appartenait à l’ancienne machine."""
        if printer != self.printer:
            self.printer = printer
            self.current = None

    def start(self, action, box, slot):
        """Retient une opération au moment de l’envoi ; action vaut load ou unload."""
        self.current = {
            "action": action,
            "box_id": box,
            "slot": None if slot is None else slot + 1,
            "sent_at": now(),
            "sent": self.clock(),
            "busy_seen": False,
            "busy_at": None,
            "idle_after_busy": False,
            "reports": [],
            "error_code": None,
        }

    def cancel(self):
        """Oublie l’opération dont l’ordre n’a pas été accepté par le cloud."""
        self.current = None

    def machine(self, busy):
        """Note l’état de la machine après chaque rapport : occupée, puis de nouveau au repos."""
        operation = self.current
        if operation is None or operation["idle_after_busy"] or busy is None:
            return
        if busy:
            operation["busy_seen"] = True
            operation["busy_at"] = self.clock()
        elif operation["busy_seen"]:
            operation["idle_after_busy"] = True

    def observe(self, payload):
        """Lit un rapport MQTT reçu après l’envoi ; renvoie True s’il concerne l’opération."""
        operation = self.current
        if operation is None or operation["idle_after_busy"] or not isinstance(payload, dict):
            return False
        changed = False
        code = machine_error_code(payload)
        if code is not None and operation["error_code"] is None:
            operation["error_code"] = code
            changed = True
        if payload.get("type") != "multiColorBox" or payload.get("action") != "feedFilament":
            return changed
        data = payload.get("data")
        boxes = data.get("multi_color_box") if isinstance(data, dict) else None
        box = next(
            (
                row
                for row in boxes or []
                if isinstance(row, dict) and row.get("id") == operation["box_id"]
            ),
            None,
        )
        feed = box.get("feed_status") if isinstance(box, dict) else None
        report = {
            "at": now(),
            "state": _report_word(payload.get("state")),
            "code": _small_int(payload.get("code")),
            "loaded_slot": _small_int(box.get("loaded_slot")) if isinstance(box, dict) else None,
            "feed_status": {name: _small_int(feed.get(name)) for name in _FEED_FIELDS}
            if isinstance(feed, dict)
            else None,
        }
        operation["reports"] = [*operation["reports"], report][-MAX_REPORTS:]
        return True

    def phase(self):
        """Renvoie l’étape constatée : sent, running, ended, end_unseen ou no_reaction ; None sinon."""
        operation = self.current
        if operation is None:
            return None
        if operation["idle_after_busy"]:
            return "ended"
        if operation["busy_seen"]:
            # Plus aucun « occupée » depuis la borne : la fin n’a pas été vue, elle n’est pas déduite.
            if self.clock() - operation["busy_at"] >= RUNNING_SECONDS:
                return "end_unseen"
            return "running"
        if self.clock() - operation["sent"] >= REACTION_SECONDS:
            return "no_reaction"
        return "sent"

    def blocking(self):
        """Indique qu’un nouvel envoi doit attendre : opération en cours ou réaction encore attendue."""
        return self.phase() in {"sent", "running"}

    def public(self, available=None, nozzle_target=None):
        """Renvoie l’opération pour le navigateur.

        available dit si la machine est au repos ; nozzle_target est la consigne de buse publiée.
        """
        operation = self.current
        if operation is None:
            return None
        phase = self.phase()
        retry_allowed = phase in {"ended", "end_unseen", "no_reaction"} and available is True
        # Essai C4 (23:37) : la machine laisse sa consigne de chauffe (250 °C) après l’opération.
        # Signalée seulement une fois l’opération finie, machine au repos ; rien n’est envoyé ici.
        nozzle_left = (
            nozzle_target
            if phase in {"ended", "end_unseen"}
            and available is True
            and type(nozzle_target) is int
            and 0 < nozzle_target <= NOZZLE_TARGET_MAX
            else None
        )
        return {
            "action": operation["action"],
            "box_id": operation["box_id"],
            "slot": operation["slot"],
            "sent_at": operation["sent_at"],
            "phase": phase,
            "error_code": operation["error_code"],
            "reports": [dict(row) for row in operation["reports"]],
            "retry_allowed": retry_allowed,
            "nozzle_target_left": nozzle_left,
        }
