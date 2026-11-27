"""Alerte d’erreur machine lue dans le champ code des rapports MQTT, selon la règle de l’atelier officiel.

Preuve : docs/protocole/REFERENCE-ATELIER-OFFICIEL.md, section « Alertes d’erreur machine ».
"""

import json
import re
from pathlib import Path

from imprimante.printer_values import now
from notifications.notification_service import ERROR_CATALOGUE, ERROR_HELP

# Plage de codes que l’atelier officiel présente comme une alerte d’erreur machine.
FIRST_CODE, LAST_CODE = 10000, 19999
# Codes que l’atelier officiel retire de sa table avant d’afficher une alerte.
IGNORED_CODES = frozenset({10347, 10348, 10349, 10502, 11401, 11402})
_REPORT_WORD = re.compile(r"[A-Za-z][A-Za-z0-9_]{0,39}")
# Textes anglais d’Anycubic Slicer Next, tirés par outils/extract_reason_codes.py (source citée dans SOURCES.md).
MACHINE_ERROR_TEXTS = json.loads(
    (Path(__file__).with_name("machine-error-texts.json")).read_text(encoding="utf-8")
)["textes"]


def machine_error_code(payload):
    """Renvoie le code d’erreur machine d’un rapport, ou None pour un rapport normal ou illisible."""
    if not isinstance(payload, dict):
        return None
    code = payload.get("code")
    if type(code) is not int or not FIRST_CODE <= code <= LAST_CODE or code in IGNORED_CODES:
        return None
    return code


def machine_error_text(code):
    """Renvoie le texte anglais de Slicer Next pour ce code, ou une chaîne vide s’il n’en a pas."""
    return MACHINE_ERROR_TEXTS.get(str(code), "")


def _report_word(value):
    """Garde un nom de type ou d’action court et sans donnée privée, sinon une chaîne vide."""
    return value if isinstance(value, str) and _REPORT_WORD.fullmatch(value) else ""


class MachineErrors:
    """Retient la dernière alerte d’erreur machine d’une imprimante jusqu’à sa fermeture."""

    def __init__(self):
        """Commence sans alerte : aucun rapport n’a encore été lu."""
        self.current = None
        self.printer = None

    def follow(self, printer):
        """Oublie l’alerte quand l’imprimante suivie change : elle appartenait à l’ancienne machine."""
        if printer != self.printer:
            self.printer = printer
            self.current = None

    def observe(self, payload):
        """Retient un nouveau code d’erreur ; renvoie True seulement si l’alerte change."""
        code = machine_error_code(payload)
        if code is None or (self.current and self.current["code"] == code):
            return False
        report = "/".join(
            word
            for word in (_report_word(payload.get("type")), _report_word(payload.get("action")))
            if word
        )
        self.current = {"code": code, "at": now(), "report": report}
        return True

    def dismiss(self, code):
        """Ferme l’alerte affichée si son code correspond ; renvoie True si elle a été fermée."""
        if self.current is None or self.current["code"] != code:
            return False
        self.current = None
        return True

    def public(self):
        """Renvoie l’alerte pour le navigateur, avec la fiche de l’atelier quand elle existe."""
        if self.current is None:
            return None
        sheet = ERROR_CATALOGUE.get(str(self.current["code"]))
        return {
            **self.current,
            "text": machine_error_text(self.current["code"]),
            "title": sheet["title"] if sheet else "",
            "help_url": sheet["source"].split("#", 1)[0] if sheet else ERROR_HELP,
            "sheet": bool(sheet),
        }
