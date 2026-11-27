"""Projection des mesures fraîches pour les widgets du portail."""

import math
import time

from aiohttp import web

from imprimante.fleet_health import FleetHealth

JOB_STATES = frozenset(
    {
        "idle",
        "printing",
        "preheating",
        "paused",
        "finished",
        "failed",
        "downloading",
        "checking",
        "slicing",
        "leveling",
        "unknown",
        "stopped",
        "error",
    }
)


def cached_readings(request, key):
    """Lit un moteur déjà suivi. Une cible disparue ne se replie jamais sur une autre."""
    registry = request.app["printer_registry"]
    if key is None:
        engine = registry.default
    elif key not in registry.catalogue():
        raise web.HTTPNotFound(text="Imprimante inconnue.")
    else:
        engine = registry.default if key == registry.default_key() else registry.entries.get(key)
    readings = getattr(engine, "atelier_readings", None)
    if readings is None:
        return {"availability": "unmonitored", "updated_at": None, "printer": None}
    if readings["availability"] in ("online", "offline", "unknown"):
        age = FleetHealth.age(readings, time.time())
        if age is None or age > FleetHealth.STALE_SECONDS:
            return {**readings, "availability": "stale", "printer": None}
    return readings


def _number(value):
    return value if type(value) in (int, float) and math.isfinite(value) else None


def _fresh(source, key):
    return (source.get("measurement_freshness") or {}).get(key, {}).get("state") == "fresh"


def _box_readings(box):
    drying = box.get("drying") or {}
    active = drying.get("is_drying") if _fresh(box, "drying") else None
    active = bool(active) if active in (True, False) else None
    return {
        "temperature": _number(box.get("temperature")) if _fresh(box, "temperature") else None,
        "humidity": _number(box.get("humidity")) if _fresh(box, "humidity") else None,
        "drying": {
            "is_drying": active,
            "remaining_time": _number(drying.get("remaining_time")) if active else None,
        },
    }


def portal_readings(snapshot):
    """Projette les seules valeurs affichables et date le dernier relevé Cloud ou MQTT."""
    now = time.time()
    age = FleetHealth.age(snapshot, now) if snapshot else None
    availability = FleetHealth.state(snapshot, age) if snapshot else "unmonitored"
    result = {
        "availability": availability,
        "updated_at": int(now - age) if age is not None else None,
        "printer": None,
    }
    if availability == "online":
        printer = snapshot["printer"]
        state = printer.get("job_state")
        result["printer"] = {
            "printer_online": True,
            "job_state": state if isinstance(state, str) and state in JOB_STATES else "unknown",
            "job_progress": _number(printer.get("job_progress")),
            "job_time_remaining": _number(printer.get("job_time_remaining")),
            "curr_nozzle_temp": _number(printer.get("curr_nozzle_temp"))
            if _fresh(printer, "curr_nozzle_temp")
            else None,
            "curr_hotbed_temp": _number(printer.get("curr_hotbed_temp"))
            if _fresh(printer, "curr_hotbed_temp")
            else None,
            "boxes": [_box_readings(box) for box in printer.get("boxes") or []],
        }
    return result
