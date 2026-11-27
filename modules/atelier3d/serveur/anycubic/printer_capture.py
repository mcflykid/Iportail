"""Capture bornée des rapports d'une imprimante : noms et types des champs, jamais leurs valeurs (#491).

Seule exception : les quatre valeurs de version du bloc `multi_color_box_version` de la réponse
`printer_info` (USIN-54), gardées uniquement si elles ont la forme d'une version ou d'un petit état.

Idée reprise de `anycubic_cloud_api/printer_capture.py` de hass-anycubic_cloud_v3 (GPL-3.0,
commit a5a2539806), réécrite ici : aucune mesure n'est gardée, seules les étiquettes de protocole.
"""

from __future__ import annotations

import re
import time
from collections import deque
from copy import deepcopy
from threading import Lock
from typing import Any

CAPTURE_SECONDS = 300
DOWNLOAD_SECONDS = 1800
MAX_FIELDS = 150
MAX_DEPTH = 8
MAX_LIST_ITEMS = 8
SAMPLE_LIMITS = {"mqtt": 80, "cloud": 20}

_KEY = re.compile(r"[A-Za-z][A-Za-z0-9_]{0,39}", re.ASCII)
# Une clé qui ressemble à un numéro de série ou à un identifiant est une valeur, pas un nom de champ.
_IDENTIFIER = re.compile(r"\d{4,}|[0-9A-Fa-f]{12,}", re.ASCII)
_SERIAL_LIKE = re.compile(r"(?=.*\d)[A-Za-z0-9]{12,}", re.ASCII)
_LABEL = re.compile(r"[A-Za-z][A-Za-z0-9_]{0,31}", re.ASCII)
_VERSION = re.compile(r"[0-9]{1,4}(?:\.[0-9]{1,4}){1,4}", re.ASCII)
_SMALL_NUMBER = re.compile(r"[0-9]{1,2}", re.ASCII)
# Les quatre champs lus tels quels dans le bloc de version de l'ACE.
ACE_VERSION_FIELDS = ("firmware_version", "target_version", "need_update", "update_status")
_TYPE_NAMES = {
    dict: "objet",
    list: "liste",
    str: "texte",
    bool: "booléen",
    int: "entier",
    float: "décimal",
    type(None): "vide",
}


def safe_key(key: object) -> bool:
    """Indique si une clé peut figurer dans le rapport ; une clé qui porte un identifiant est masquée."""
    return (
        isinstance(key, str)
        and bool(_KEY.fullmatch(key))
        and not _IDENTIFIER.search(key)
        and not _SERIAL_LIKE.fullmatch(key)
    )


def _label(value: object) -> str | None:
    """Garde une étiquette de protocole courte (type, action, état) ; tout le reste est écarté."""
    if isinstance(value, str) and _LABEL.fullmatch(value) and safe_key(value):
        return value
    return None


def mqtt_kind(topic: str) -> str:
    """Nomme un sujet MQTT par ce qui suit la clé de l'imprimante (7ᵉ segment) : `{type}/report`,
    `ota/{type}/report` ou `response` ; le numéro de boîtier et tout segment douteux sont écartés."""
    tail = topic.split("/")[7:]
    if tail == ["response"]:
        return "response"
    if len(tail) >= 2 and tail[-1] == "report":
        words = tail[:2] if tail[0] == "ota" else tail[:1]
        if len(tail) - 1 >= len(words) and all(_label(word) for word in words):
            return "/".join([*words, "report"])
    return "autre"


def field_types(payload: object) -> dict[str, Any]:
    """Renvoie les chemins des champs et leurs types ; les éléments d'une liste partagent le chemin « [] »."""
    fields: dict[str, set[str]] = {}
    lengths: dict[str, int] = {}
    stats = {"masked_keys": 0, "truncated": False}

    def visit(value: object, path: str, depth: int) -> None:
        if depth > MAX_DEPTH:
            stats["truncated"] = True
            return
        if path:
            if path not in fields and len(fields) >= MAX_FIELDS:
                stats["truncated"] = True
                return
            fields.setdefault(path, set()).add(_TYPE_NAMES.get(type(value), "autre"))
        if isinstance(value, dict):
            for key, item in value.items():
                if safe_key(key):
                    visit(item, f"{path}.{key}" if path else key, depth + 1)
                else:
                    stats["masked_keys"] += 1
        elif isinstance(value, list):
            # La longueur d'une liste (nombre d'emplacements, de boîtiers) aide à prouver un format.
            lengths[path] = max(lengths.get(path, 0), min(len(value), 999))
            if len(value) > MAX_LIST_ITEMS:
                stats["truncated"] = True
            for item in value[:MAX_LIST_ITEMS]:
                visit(item, f"{path}[]", depth + 1)

    visit(payload, "", 0)
    rows = {
        path: {
            "type": "|".join(sorted(types)),
            **({"longueur": lengths[path]} if path in lengths else {}),
        }
        for path, types in fields.items()
    }
    return {"fields": rows, "masked_keys": stats["masked_keys"], "truncated": stats["truncated"]}


def _ace_value(name: str, value: object) -> object:
    """Garde une version ou un petit état tels quels ; toute autre forme est écartée avec son seul type."""
    if name in ("firmware_version", "target_version"):
        if isinstance(value, str) and _VERSION.fullmatch(value):
            return value
    elif isinstance(value, bool) or (isinstance(value, int) and 0 <= value <= 9):
        return value
    elif isinstance(value, str) and _SMALL_NUMBER.fullmatch(value):
        # Le modèle déclare `update_status` en texte et lit `need_update` avec int() : le cloud peut les écrire en texte.
        return value
    elif name == "update_status" and _label(value) is not None:
        return value
    if value is None:
        return None
    return f"écartée ({_TYPE_NAMES.get(type(value), 'autre')})"


def ace_versions(payload: object) -> list[dict[str, Any]] | None:
    """Relève, pour chaque ACE de `data.multi_color_box_version`, les quatre valeurs de version et les noms
    (sans valeur) des autres champs ; None si le bloc est absent. Aucun identifiant n'est gardé."""
    data = payload.get("data") if isinstance(payload, dict) else None
    block = data.get("multi_color_box_version") if isinstance(data, dict) else None
    if isinstance(block, dict):
        block = [block]
    if not isinstance(block, list):
        return None
    rows = []
    for box in block[:MAX_LIST_ITEMS]:
        if not isinstance(box, dict):
            rows.append({"type": _TYPE_NAMES.get(type(box), "autre")})
            continue
        row: dict[str, Any] = {
            name: _ace_value(name, box[name]) for name in ACE_VERSION_FIELDS if name in box
        }
        others = [key for key in box if key not in ACE_VERSION_FIELDS]
        row["autres_champs"] = sorted(key for key in others if safe_key(key))
        row["champs_masques"] = sum(1 for key in others if not safe_key(key))
        rows.append(row)
    return rows


class PrinterCapture:
    """Capture d'une seule imprimante à la fois, partagée par le fil MQTT et les requêtes web."""

    def __init__(self, clock=time.monotonic) -> None:
        """Prépare une capture inactive ; clock permet aux tests de fixer l'heure."""
        self._clock = clock
        self._lock = Lock()
        self._printer: str | None = None
        self._started = 0.0
        self._counts = dict.fromkeys(SAMPLE_LIMITS, 0)
        self._samples = {source: deque(maxlen=size) for source, size in SAMPLE_LIMITS.items()}

    def start(self, printer_id: object) -> None:
        """Lance cinq minutes de capture pour cette imprimante et efface la capture précédente."""
        with self._lock:
            self._printer = str(printer_id)
            self._started = self._clock()
            self._counts = dict.fromkeys(SAMPLE_LIMITS, 0)
            for samples in self._samples.values():
                samples.clear()

    def recording(self, printer_id: object) -> bool:
        """Indique si cette imprimante est en cours de capture."""
        with self._lock:
            return (
                self._printer is not None
                and self._printer == str(printer_id)
                and self._clock() - self._started < CAPTURE_SECONDS
            )

    def record(self, printer_id: object, source: str, kind: str, payload: object) -> None:
        """Ajoute un échantillon expurgé ; ignore les autres imprimantes et tout ce qui suit la fenêtre."""
        if printer_id is None or source not in SAMPLE_LIMITS or not self.recording(printer_id):
            return
        # L'analyse se fait hors verrou : le fil MQTT ne bloque pas une requête web.
        summary = field_types(payload)
        labels = {}
        if isinstance(payload, dict):
            labels = {
                name: label
                for name in ("type", "action", "state")
                if (label := _label(payload.get(name))) is not None
            }
        versions = ace_versions(payload) if kind == "printer_info" else None
        with self._lock:
            elapsed = self._clock() - self._started
            if self._printer != str(printer_id) or elapsed >= CAPTURE_SECONDS:
                return
            self._counts[source] += 1
            samples = self._samples[source]
            last = samples[-1] if samples else None
            if (
                last
                and last["kind"] == kind
                and last["labels"] == labels
                and last["fields"] == summary["fields"]
                and last.get("ace_versions") == versions
            ):
                last["repeats"] += 1
                return
            samples.append(
                {
                    "seconds": round(elapsed, 1),
                    "kind": kind,
                    "labels": labels,
                    "repeats": 1,
                    **summary,
                    **({"ace_versions": versions} if versions is not None else {}),
                }
            )

    def export(self, printer_id: object) -> dict[str, Any] | None:
        """Renvoie la capture de cette imprimante pendant trente minutes, sinon None."""
        with self._lock:
            elapsed = self._clock() - self._started
            if (
                self._printer is None
                or self._printer != str(printer_id)
                or elapsed >= DOWNLOAD_SECONDS
            ):
                return None
            return {
                "schema_version": 1,
                "recording": elapsed < CAPTURE_SECONDS,
                "window_seconds": CAPTURE_SECONDS,
                "elapsed_seconds": round(min(elapsed, CAPTURE_SECONDS)),
                "received": dict(self._counts),
                "samples": {source: deepcopy(list(rows)) for source, rows in self._samples.items()},
            }
