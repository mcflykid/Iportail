# SPDX-License-Identifier: GPL-3.0-or-later
"""Adaptateur web autonome de l’API Anycubic avec suivi MQTT et commandes sérialisées."""

from atelier.dossiers import donnees
import asyncio, contextlib, hashlib, json, logging, os, pathlib, re, time, uuid
from datetime import datetime
from aiohttp import web
from anycubic.vendor_config import load_vendor_config

load_vendor_config()
from imprimante import camera_sessions
from atelier.diagnostic_findings import diagnostic_findings
from imprimante.camera_sessions import (
    CAMERA_VIEWER_TTL as CAMERA_VIEWER_TTL,
    camera_transport_failure as camera_transport_failure,
    camera_viewer_deadline as camera_viewer_deadline,
    close_idle_camera as close_idle_camera,
    expire_camera_viewers as expire_camera_viewers,
    prune_camera_viewers as prune_camera_viewers,
    schedule_camera_expiry as schedule_camera_expiry,
)
from imprimante.file_preview import find_project_preview_url
from imprimante.print_archive import PrintArchive, archive_download, archive_upload
from imprimante.file_uploads import purge_abandoned_uploads, upload_operation
from anycubic.cloud_extras import download_preview, key as task_key, trusted_url
from imprimante.temperature_history import TemperatureHistory, ace_readings
from imprimante.print_preflight import (
    ensure_firmware_ready,
    evaluate_preflight,
    filament_shortfalls,
    launch_tracking_for_gcode,
)
from imprimante.printer_registry import PrinterRegistry, select_printer, printer_key
from imprimante.printer_engine import CloudPageAPI as CloudPageAPI, Engine, engine
from imprimante.fleet_health import FleetHealth
from atelier.bobines_portail import ajouter_bobines
from atelier.mesures_portail import portal_readings
from atelier.monitoring import Monitoring
from notifications.notification_reports import collect_history
from notifications.notification_settings import DELIVERY_KEY, install_discord
from atelier.request_validation import json_object
from imprimante.maintenance import filament_kg, maintenance_rows, update_maintenance
from imprimante.nozzle import read_nozzle, update_nozzle
from imprimante.plate import read_plate, update_plate
from imprimante.print_queue import read_queue, update_queue
from imprimante.print_observations import (
    drying_advice,
    heat_alerts,
    observe_timeline,
    read_timelines,
)
from notifications.notification_delivery import PrintEvent, private_json
from imprimante.printer_values import integer, now as now, safeget, stored_print_name
from imprimante import printer_files
from atelier.web_host import (
    APP_VERSION,
    SENSITIVE_ACTIONS,
    access_control,
    consume_action_ticket,
)
from atelier.command_journal import (
    CLOUD_ONLY_ACTIONS,
    CommandJournal,
    REPORTED_OUTCOMES,
    JournalMQTT,
    command_dispatch,
)
from atelier.command_journal_web import (
    COMMAND_JOURNAL_KEY,
    COMMAND_MQTT_KEY,
    CommandWaitExpired,
    audit_command,
    command_journal,
    recorded_command,
    save_command_event,
)
from atelier.operational_logging import (
    LoggingConfigurationError,
    configure_logging,
    log_event,
    request_context,
    safe_exception_frames,
)
from anycubic.http_transport import AnycubicRateLimited
from anycubic.printer_capture import CAPTURE_SECONDS, DOWNLOAD_SECONDS
from imprimante.native_controls import task_details as task_details
from anycubic_cloud_api.api.mqtt import AnycubicMQTTAPI as AnycubicMQTTAPI
from anycubic.mqtt_transport import CloudMQTTTransport as CloudMQTTTransport
from anycubic_cloud_api.data_models.orders import (
    AnycubicBaseOrderRequest as AnycubicBaseOrderRequest,
)
from anycubic.exceptions import AnycubicCameraSessionError, AnycubicOrderRefused

COMMAND_READ_WAIT_SECONDS = 30
OPS_LOG = logging.getLogger("cloud_page.server")
HTTP_LOG = logging.getLogger("cloud_page.http")
MONITORING_KEY = web.AppKey("monitoring", Monitoring)


def request_engine(request):
    """Les appels directs de tests gardent leur doublure ; les requêtes HTTP ont une cible figée par middleware."""
    return request.get("selected_engine", engine) if isinstance(request, web.Request) else engine


def verify_printer_target(request, selected, *, require_model=True):
    """Refuse une cible modifiée pendant une attente ; la vérification précède tout envoi physique sous verrou."""
    if isinstance(request, web.Request):
        expected = request.get("printer_key")
        registry = getattr(selected, "fleet_registry", None)
        if expected and registry and expected not in registry.catalogue():
            raise ValueError("Cette imprimante a quitté le compte. Aucune commande envoyée.")
        if expected and (
            (selected.printer is None and require_model)
            or (selected.printer is not None and printer_key(selected.printer.id) != expected)
        ):
            raise ValueError(
                "L’imprimante ciblée a changé ou n’est pas prête. Actualisez sans répéter la commande."
            )


@web.middleware
async def operational_requests(request, handler):
    """Corrèle statut et durée HTTP sans enregistrer paramètres, corps, cookie ni adresse client."""
    request_id = uuid.uuid4().hex
    resource = getattr(request.match_info.route, "resource", None)
    route = getattr(resource, "canonical", None) or "unmatched"
    context = {"request_id": request_id, "method": request.method, "route": route}
    token = request_context.set(context)
    started = time.monotonic()
    status = 500
    try:
        try:
            response = await handler(request)
        except web.HTTPException as error:
            status = error.status
            if not error.prepared:
                error.headers["X-Request-ID"] = request_id
            raise
        status = response.status
        if not response.prepared:
            response.headers["X-Request-ID"] = request_id
        return response
    finally:
        if monitor := request.app.get(MONITORING_KEY):
            with contextlib.suppress(Exception):
                monitor.record_http(status, (time.monotonic() - started) * 1000)
        level = (
            logging.ERROR
            if status >= 500
            else logging.WARNING
            if status >= 400
            else logging.INFO
            if request.method not in {"GET", "HEAD", "OPTIONS"}
            else logging.DEBUG
        )
        log_event(
            HTTP_LOG,
            level,
            "http_request",
            message="Requête HTTP terminée"
            if status < 400
            else "Requête HTTP refusée ou en échec ; consultez les événements de cette requête",
            **context,
            status=status,
            duration_ms=round((time.monotonic() - started) * 1000, 1),
        )
        request_context.reset(token)


@web.middleware
async def errors(request, handler):
    """Convertit les erreurs en réponses HTTP sans publier les détails internes des exceptions inattendues."""
    try:
        return await handler(request)
    except web.HTTPException:
        raise
    except AnycubicRateLimited as error:
        return web.json_response(
            {"ok": False, "message": str(error), "retry_after_seconds": error.retry_after},
            status=503,
            headers={"Retry-After": str(error.retry_after), "Cache-Control": "no-store"},
        )
    except AnycubicCameraSessionError as e:
        request_engine(request).event("Caméra", e.reason)
        return web.json_response(
            {"ok": False, "message": str(e), "camera_error": e.reason}, status=409
        )
    except AnycubicOrderRefused as e:
        return web.json_response(
            {"ok": False, "message": str(e), "reason_code": e.code}, status=409
        )
    except ValueError as e:
        log_event(
            OPS_LOG,
            logging.WARNING,
            "invalid_request",
            message="Paramètres de la requête refusés; consultez le type et les repères de pile",
            error_type=type(e).__name__,
            frames=safe_exception_frames(e),
        )
        return web.json_response({"ok": False, "message": str(e)[:200]}, status=400)
    except (KeyError, TypeError) as e:
        log_event(
            OPS_LOG,
            logging.WARNING,
            "invalid_request",
            message="Structure de requête invalide ; vérifiez les paramètres du formulaire",
            error_type=type(e).__name__,
            frames=safe_exception_frames(e),
        )
        return web.json_response(
            {"ok": False, "message": "Données de la demande invalides."}, status=400
        )
    except Exception as e:
        log_event(
            OPS_LOG,
            logging.ERROR,
            "request_failure",
            message="Traitement interrompu par une erreur inattendue ; utilisez la référence de requête pour retrouver son contexte",
            error_type=type(e).__name__,
            frames=safe_exception_frames(e),
        )
        request_engine(request).event("Erreur", type(e).__name__)
        return web.json_response(
            {
                "ok": False,
                "message": (
                    "La caméra ne répond pas pour le moment. Réessayez dans quelques secondes."
                    if request.path == "/imprimante-api/camera-session"
                    else "Anycubic n’a pas confirmé cette opération. Vérifiez l’état de la machine avant un nouvel essai."
                ),
            },
            status=409,
        )


async def status(req):
    """Renvoie l’état de la cible propre à la requête, sans sélection globale ni cache navigateur."""
    engine = request_engine(req)
    if isinstance(engine, Engine):
        await engine.refresh_pending_stored_project()
    snapshot = engine.snapshot()
    if os.environ.get("ATELIER3D_INTEGRE") == "1":
        account = getattr(engine, "account", None)
        credentials = getattr(account, "credentials", None)
        snapshot["account_configured"] = bool(credentials and credentials.is_file())
    printer = snapshot.get("printer")
    if isinstance(req, web.Request) and printer:
        registry = req.app.get("printer_registry")
        history = registry.history(engine) if registry else None
        heating = printer.get("job_state") in ("preheating", "printing")
        drying = bool(printer.get("boxes")) and printer.get("job_in_progress") is False
        if history is not None and (heating or drying):
            samples = history.recent(1)
            at = time.time()
            if heating:
                snapshot["heat_alerts"] = heat_alerts(printer, samples, at)
            if drying:
                snapshot["drying_advice"] = drying_advice(
                    printer, snapshot.get("presets") or [], samples, at
                )
    if (
        isinstance(req, web.Request)
        and printer
        and isinstance(getattr(engine, "state_dir", None), pathlib.Path)
    ):
        statistics = printer.get("statistics") or {}
        try:
            rows = await asyncio.to_thread(
                maintenance_rows,
                engine.state_dir / "maintenance.json",
                statistics.get("hours"),
                material=statistics.get("material"),
            )
            printer["maintenance_due"] = sum(
                row["enabled"] and row["elapsed"] is not None and row["elapsed"] >= row["interval"]
                for row in rows
            )
        except (OSError, ValueError):
            pass
    if isinstance(req, web.Request) and printer and (tracker := req.app.get(COMMAND_MQTT_KEY)):
        # Origines dont la machine a rapporté la fin (`axis/move` `done`) ; l’atelier n’affiche « confirmée » qu’alors.
        groups = tracker.axes_confirmed.get(req.get("printer_key"), ())
        snapshot["axes_origin_confirmed"] = {"xy": "xy" in groups, "z": "z" in groups}
    if isinstance(req, web.Request) and (tracking := req.query.get("print_tracking")):
        tracker = req.app.get(COMMAND_MQTT_KEY)
        if tracker and re.fullmatch(r"[a-f0-9-]{36}|[a-f0-9]{24}", tracking):
            reference = (req.get("printer_key"), tracking)
            received = tracker.print_starts.get(reference)
            sent = tracker.print_sends.get(reference)
            snapshot["print_sending"] = sent is not None and time.time() - sent <= 300
            snapshot["print_started"] = received is not None and time.time() - received <= 300
            snapshot["print_cancellable"] = (
                tracker.print_transfers.get(reference) is False and sent is None
            )
    return web.json_response(snapshot, headers={"Cache-Control": "no-store"})


async def cancel_print_transfer(req):
    """Annule une demande encore en transfert sans émettre de commande physique."""
    data = await json_object(req)
    reference = data.get("reference")
    tracker = req.app.get(COMMAND_MQTT_KEY)
    cancelled = bool(
        tracker
        and isinstance(reference, str)
        and tracker.cancel_print_transfer((req.get("printer_key"), reference))
    )
    return web.json_response({"cancelled": cancelled}, headers={"Cache-Control": "no-store"})


async def maintenance(req):
    """Lit ou modifie l’entretien local de la cible sélectionnée."""
    engine = request_engine(req)
    if engine.printer is None:
        raise ValueError("Connexion en cours")
    statistics = engine.snapshot().get("printer", {}).get("statistics") or {}
    hours, material = statistics.get("hours"), statistics.get("material")
    path = engine.state_dir / "maintenance.json"
    defaults = "kobra s1" in str(safeget(engine, "printer.machine_name", "")).casefold()
    if req.method == "POST":
        data = await json_object(req)
        async with engine.lock:
            rows = await asyncio.to_thread(
                update_maintenance,
                path,
                data,
                hours,
                int(time.time()),
                defaults=defaults,
                material=material,
                nozzle_path=engine.state_dir / "nozzle.json",
            )
    else:
        rows = await asyncio.to_thread(
            maintenance_rows, path, hours, defaults=defaults, material=material
        )
    return web.json_response(
        {"items": rows, "hours": hours, "kg": filament_kg(material)},
        headers={"Cache-Control": "no-store"},
    )


async def nozzle(req):
    """Lit ou enregistre la buse montée de la cible : une fiche locale, aucune commande envoyée."""
    engine = request_engine(req)
    path = engine.state_dir / "nozzle.json"
    if req.method == "POST":
        data = await json_object(req)
        async with engine.lock:
            current = await asyncio.to_thread(update_nozzle, path, data)
    else:
        current = await asyncio.to_thread(read_nozzle, path)
    return web.json_response({"nozzle": current}, headers={"Cache-Control": "no-store"})


async def plate(req):
    """Lit ou enregistre la plaque montée de la cible : une fiche locale, aucune commande envoyée."""
    engine = request_engine(req)
    path = engine.state_dir / "plate.json"
    if req.method == "POST":
        data = await json_object(req)
        async with engine.lock:
            current = await asyncio.to_thread(update_plate, path, data)
    else:
        current = await asyncio.to_thread(read_plate, path)
    return web.json_response({"plate": current}, headers={"Cache-Control": "no-store"})


async def print_queue(req):
    """Met à jour les références Cloud en file, sans appeler de commande de lancement."""
    engine = request_engine(req)
    path = engine.state_dir / "print-queue.json"
    if req.method == "POST":
        data = await json_object(req)
        handle, action = data.get("handle"), data.get("action")
        if not isinstance(handle, str):
            raise ValueError("Fichier introuvable")
        file = engine.cloudfiles.get(handle)
        selected = data.get("slots", [])
        if (
            not isinstance(selected, list)
            or len(selected) > 8
            or any(type(slot) is not int or not 1 <= slot <= 8 for slot in selected)
        ):
            raise ValueError("Emplacement ACE invalide.")
        entry = None
        if file and safeget(file, "gcode_id", 0):
            seconds = safeget(file, "_estimate")
            details = (
                {"seconds": seconds} if type(seconds) is int and 0 < seconds <= 30 * 86400 else {}
            )
            details.update(
                printer_files.cloud_filament_details(file, safeget(engine, "printer.machine_name"))
            )
            entry = {"name": file.old_filename, "details": details, "slots": selected}
        async with engine.lock:
            rows = await asyncio.to_thread(
                update_queue, path, action, handle, entry, data.get("before")
            )
    else:
        rows = await asyncio.to_thread(read_queue, path)
    return web.json_response(
        {
            "items": [
                {
                    **row,
                    "available": bool(safeget(engine.cloudfiles.get(row["handle"]), "gcode_id")),
                }
                for row in rows
            ]
        },
        headers={"Cache-Control": "no-store"},
    )


async def printers(req):
    """Renvoie les noms et références opaques du compte ; aucun identifiant cloud brut."""
    return web.json_response(
        req.app["printer_registry"].choices(), headers={"Cache-Control": "no-store"}
    )


async def fleet(req):
    """Résume les seuls moteurs déjà suivis sans démarrer de collecte pour une autre machine."""
    return web.json_response(
        req.app["fleet_health"].snapshot(req.app["printer_registry"]),
        headers={"Cache-Control": "no-store"},
    )


async def monitoring(req):
    """Renvoie les métriques locales et l’état des moteurs déjà créés, sans réveiller de cible."""
    monitor = req.app.get(MONITORING_KEY)
    if monitor is None:
        raise web.HTTPServiceUnavailable(text="Supervision locale indisponible.")
    registry = req.app.get("printer_registry")
    primary = getattr(registry, "default", engine)
    return web.json_response(
        monitor.snapshot(primary, registry), headers={"Cache-Control": "no-store"}
    )


async def health(req):
    """Renvoie la disponibilité du service HTTP, indépendamment de celle du cloud."""
    return web.json_response({"service": "ok"})


def printer_identity(engine):
    """Renvoie le modèle et le firmware s'ils ont la forme attendue ; sinon None, pour ne rien laisser fuir."""
    model = safeget(engine.printer, "machine_name")
    firmware = safeget(engine.printer, "fw_version.firmware_version")
    return {
        "model": model
        if isinstance(model, str)
        and re.fullmatch(
            r"(?:Anycubic )?(?:Kobra|Photon|Mega|Chiron|Vyper)(?:[ A-Za-z0-9+-]{0,44})", model
        )
        else None,
        "firmware": firmware
        if isinstance(firmware, str) and re.fullmatch(r"[vV]?\d+(?:\.\d+){1,5}", firmware)
        else None,
    }


async def diagnostic(req):
    """Télécharge les informations locales autorisées, même si le Cloud ne répond plus."""
    engine = request_engine(req)
    counters = getattr(engine.api, "mqtt_diagnostics", {})
    features = engine.extras.features() if engine.extras else {}
    payload = {
        "version": APP_VERSION,
        "cloud_available": bool(engine.ok and engine.api),
        **printer_identity(engine),
        "capabilities": {
            name: features[name]
            for name in (
                "camera_timelapse_support",
                "fod_support",
                "factory_reset_support",
            )
            if name in features
        },
        "mqtt": {
            name: counters[name]
            for name in (
                "unknown_reports",
                "unknown_types",
                "unhandled_reports",
                "decode_errors",
                "processing_errors",
            )
            if name in counters and type(counters[name]) is int and counters[name] >= 0
        },
    }
    if req.query.get("developer") == "1":
        snapshot = engine.snapshot()
        printer = snapshot.get("printer") or {}
        trace = getattr(engine, "stored_print_trace", None)
        stored_print = dict(trace[1]) if trace and trace[0] is engine.printer else None
        tracker = req.app.get(COMMAND_MQTT_KEY) if isinstance(req, web.Request) else None
        if stored_print is not None and tracker and len(trace) > 2 and trace[2]:
            reference = (req.get("printer_key"), trace[2])
            confirmed_at = tracker.print_starts.get(reference)
            stored_print["machine_start_confirmed"] = confirmed_at is not None
            # Une confirmation MQTT seule ne rattache pas une ancienne demande à la tâche courante.
            project = printer.get("command_project")
            name = stored_print_name(printer.get("job_name"))
            stored_print["fresh_project_reported"] = bool(project and project != trace[3])
            stored_print["expected_file_reported"] = bool(
                name and name == stored_print_name(trace[4])
            )
            stored_print["preparation_identified"] = bool(printer.get("stored_print_preparing"))
            stored_print["matches_active_job"] = bool(
                confirmed_at is not None
                and 0 <= time.time() - confirmed_at <= 300
                and stored_print["fresh_project_reported"]
                and stored_print["expected_file_reported"]
            )
        if stored_print is not None:
            preparation = stored_print.get("serialized_preparation") or {}
            stored_print["option_evidence"] = {
                # Une option sérialisée et un lancement accepté ne prouvent pas un artefact vidéo.
                "timelapse_requested": preparation.get("camera_timelapse") == 1,
                "timelapse_artifact_observed": None,
                "combined_drying_available": False,
            }
        primary = getattr(engine.api, "cloud_engine", None)
        sample = engine.mqtt_clock_sample
        signal_age = round(time.monotonic() - sample[0]) if sample else None
        own_signals = engine.developer_signals.read()
        now_s = time.time()
        last_mqtt_fans = {}
        for signal in own_signals:
            if signal["phase"] == "receive":
                for name, value in signal.get("ventilateurs", {}).items():
                    last_mqtt_fans[name] = {
                        "value": value,
                        "receive_ms": signal["ms"],
                        "type": signal["type"],
                    }
        payload["developer"] = {
            "signal_scope": "printer"
            if primary and primary is not engine
            else "printer_and_account",
            "signals": own_signals,
            "signal_now_ms": engine.developer_signals.elapsed_ms(),
            "fans": {
                "snapshot": {
                    name: printer[name]
                    for name in ("fan_speed_pct", "aux_fan_speed_pct", "box_fan_level")
                    if type(printer.get(name)) in (int, float)
                },
                "latest_mqtt": last_mqtt_fans,
            },
            "mqtt_connected": bool(snapshot.get("mqtt_connected")),
            "job_active": printer.get("job_in_progress") is True,
            "freshness_s": {
                key: max(0, round(now_s - datetime.fromisoformat(stamp).timestamp()))
                if isinstance(stamp, str)
                else None
                for key in ("updated_at", "mqtt_updated_at")
                for stamp in [snapshot.get(key)]
            },
            "finish_timing": {
                "elapsed_min": printer.get("job_time_elapsed"),
                "reported_remaining_min": printer.get("job_time_remaining"),
                "mqtt_timestamp_vs_received_s": sample[1] if sample and signal_age <= 300 else None,
                "clock_sample_age_s": signal_age,
            },
            "last_stored_print": stored_print,
            "ace": [
                {
                    "loaded_index": box.get("loaded_slot")
                    if type(box.get("loaded_slot")) is int
                    else None,
                    "observed_slot": next(
                        (
                            spool["display_slot"]
                            for spool in box.get("spools") or []
                            if type(box.get("loaded_slot")) is int
                            and spool.get("local_slot") == box["loaded_slot"] + 1
                            and spool.get("spool_loaded") is True
                            and type(spool.get("display_slot")) is int
                        ),
                        None,
                    ),
                    "available_slots": [
                        spool["display_slot"]
                        for spool in box.get("spools") or []
                        if spool.get("spool_loaded") is True
                        and type(spool.get("display_slot")) is int
                    ],
                }
                for box in printer.get("boxes") or []
            ],
        }
        valeurs_affichees = dict(printer)
        for boite in printer.get("boxes") or []:
            identifiant = str(boite.get("box_id"))
            if identifiant not in {"0", "1", "2", "3"}:
                continue
            for nom in ("temperature", "humidity"):
                valeurs_affichees[f"ace:{identifiant}:{nom}"] = boite.get(nom)
            valeurs_affichees[f"ace:{identifiant}:drying"] = (boite.get("drying") or {}).get(
                "is_drying"
            )
        payload["developer"]["mesures"] = engine.measurements.diagnostic(
            getattr(engine.api, "measurement_epoch", None)
            if snapshot.get("mqtt_connected")
            else None,
            valeurs_affichees,
            en_ligne=printer.get("printer_online") is True,
        )
        details = payload["developer"]
        session_phase = getattr(engine.api, "session_phase", "idle")
        if session_phase not in ("renewing", "renewed", "deferred", "refused"):
            session_phase = "idle"
        mqtt_at = getattr(engine, "mqtt_exchange_at", None)
        mqtt_age = (
            max(0, round(now_s - datetime.fromisoformat(mqtt_at).timestamp())) if mqtt_at else None
        )
        details["connection"] = {
            "cloud": {
                "state": "available" if payload["cloud_available"] else "unavailable",
                "last_success_age_s": details["freshness_s"]["updated_at"],
                "last_success_at": snapshot.get("updated_at"),
                "cause": "reconnect_required"
                if getattr(getattr(engine, "account", None), "login_blocked", False)
                else "session_" + session_phase
                if session_phase in ("renewing", "deferred", "refused")
                else "cloud_unavailable"
                if not payload["cloud_available"]
                else None,
                "session": session_phase,
            },
            "mqtt": {
                "state": "connected" if details["mqtt_connected"] else "disconnected",
                "last_success_age_s": mqtt_age,
                "last_success_at": mqtt_at,
                "cause": "mqtt_disconnected" if not details["mqtt_connected"] else None,
            },
        }
        details["findings"] = diagnostic_findings(
            details["freshness_s"],
            details["ace"],
            details["last_stored_print"],
            details["job_active"],
        )
    return web.json_response(
        payload,
        headers={
            "Content-Disposition": 'attachment; filename="diagnostic-anycubic.json"',
            "Cache-Control": "no-store",
        },
    )


async def diagnostic_capture(req):
    """POST lance cinq minutes de capture de l'imprimante choisie ; GET télécharge le rapport expurgé.

    Rien n'est envoyé au cloud ni à l'imprimante : la capture lit les rapports qui arrivent déjà.
    """
    engine = request_engine(req)
    capture = getattr(engine.api, "printer_capture", None)
    printer = engine.printer
    if req.method == "GET" and req.headers.get("X-Capture-State") == "1":
        rapport = capture.export(printer.id) if capture and printer else None
        # L’écran Réglages consulte uniquement le minuteur. Le rapport complet est téléchargé sur demande.
        etat = {k: rapport[k] for k in ("recording", "window_seconds", "elapsed_seconds")} if rapport else None
        return web.json_response({"capture": etat}, headers={"Cache-Control": "no-store"})
    if capture is None or printer is None:
        raise web.HTTPServiceUnavailable(
            text="Connexion au cloud indisponible : la capture ne peut pas démarrer."
        )
    if req.method == "POST":
        capture.start(printer.id)
        return web.json_response(
            {
                "recording": True,
                "window_seconds": CAPTURE_SECONDS,
                "download_seconds": DOWNLOAD_SECONDS,
            },
            headers={"Cache-Control": "no-store"},
        )
    report = capture.export(printer.id)
    if report is None:
        raise web.HTTPNotFound(
            text="Aucune capture récente pour cette imprimante. Lancez-en une, puis revenez ici."
        )
    payload = {
        "version": APP_VERSION,
        **printer_identity(engine),
        "notice": (
            "Noms et types des champs reçus, sans leurs valeurs. "
            "Relisez ce fichier avant de le partager."
        ),
        "capture": report,
    }
    return web.json_response(
        payload,
        headers={
            "Content-Disposition": 'attachment; filename="capture-imprimante.json"',
            "Cache-Control": "no-store",
        },
    )


async def files(req):
    """Renvoie les fichiers cloud sous verrou ; lève ValueError sans connexion ou si la page est invalide."""
    engine = request_engine(req)
    if not engine.api:
        raise ValueError("Connexion en cours")
    page = integer(req.query.get("page", 1), 1, 1000)
    folder = req.query.get("folder")
    if folder is not None and not re.fullmatch(r"root|[a-f0-9]{20}", folder):
        raise ValueError("Dossier Cloud invalide")
    async with engine.lock:
        return web.json_response(
            await (
                engine.cloud_files(page) if folder is None else engine.cloud_files(page, folder)
            ),
            headers={"Cache-Control": "no-store"},
        )


async def history(req):
    """Renvoie une page du journal ; lève ValueError sans connexion ou si la page est invalide."""
    engine = request_engine(req)
    if not engine.api:
        raise ValueError("Connexion en cours")
    page = integer(req.query.get("page", 1), 1, 1000)
    source = req.query.get("source")
    if source not in (None, "legacy", "slicer"):
        raise ValueError("Journal de notifications invalide")
    async with engine.lock:
        return web.json_response(
            await (
                engine.print_history(page) if source is None else engine.print_history(page, source)
            ),
            headers={"Cache-Control": "no-store"},
        )


async def history_read(req):
    """Renvoie la confirmation de lecture ; lève ValueError si la clé de notification est invalide."""
    engine = request_engine(req)
    data = await json_object(req)
    source = data.get("source", "legacy")
    if source not in ("legacy", "slicer"):
        raise ValueError("Journal de notifications invalide")
    if data.get("all") is not True and not re.fullmatch(r"[a-f0-9]{20}", str(data.get("key", ""))):
        raise ValueError("Notification invalide")
    if not engine.api:
        raise ValueError("Connexion en cours")
    async with engine.lock:
        return web.json_response(
            await (
                engine.notifications.mutate_slicer(
                    engine.api, data.get("key"), data.get("all") is True
                )
                if source == "slicer"
                else engine.mark_history_read(data.get("key"), data.get("all") is True)
            ),
            headers={"Cache-Control": "no-store"},
        )


async def history_delete(req):
    """Renvoie la confirmation d’effacement ; lève ValueError si la clé de notification est invalide."""
    engine = request_engine(req)
    data = await json_object(req)
    source = data.get("source", "legacy")
    if source not in ("legacy", "slicer"):
        raise ValueError("Journal de notifications invalide")
    async with audit_command(req, engine, "history-delete", None, {}) as audit:
        if data.get("all") is not True and not re.fullmatch(
            r"[a-f0-9]{20}", str(data.get("key", ""))
        ):
            raise ValueError("Notification invalide")
        async with engine.lock:
            async with cloud_mutation_operation(engine):
                if not engine.api:
                    raise ValueError("Connexion en cours")
                if audit:
                    audit["outcome"] = "inconnue"
                    await save_command_event(req, audit)
                result = await (
                    engine.notifications.mutate_slicer(
                        engine.api, data.get("key"), data.get("all") is True, delete=True
                    )
                    if source == "slicer"
                    else engine.delete_history(data.get("key"), data.get("all") is True)
                )
                if audit:
                    audit["outcome"] = "acceptée"
                return web.json_response(result, headers={"Cache-Control": "no-store"})


async def machine_error_dismiss(req):
    """Ferme localement l’alerte d’erreur machine ; rien n’est envoyé à Anycubic. Lève ValueError si le code est invalide."""
    engine = request_engine(req)
    data = await json_object(req)
    code = data.get("code")
    if type(code) is not int:
        raise ValueError("Code d’erreur invalide")
    return web.json_response(
        {"ok": True, "dismissed": engine.machine_errors.dismiss(code)},
        headers={"Cache-Control": "no-store"},
    )


async def account_reconnect(req):
    """Relance la connexion au compte Anycubic avec les identifiants enregistrés ; aucun ordre n'est envoyé à une imprimante."""
    engine = request_engine(req)
    owner = engine.fleet_registry.default if engine.fleet_registry else engine
    await owner.account.reconnect(owner.session)
    return web.json_response(
        {"ok": True, "message": "Compte Anycubic reconnecté."},
        headers={"Cache-Control": "no-store"},
    )


async def account_configure(req):
    """Associe un compte Anycubic après validation serveur, sans journaliser ou renvoyer ses identifiants."""
    if os.environ.get("ATELIER3D_INTEGRE") != "1":
        raise web.HTTPNotFound()
    if req.content_type != "application/json":
        raise web.HTTPUnsupportedMediaType()
    try:
        brut = await req.content.readexactly(2049)
    except asyncio.IncompleteReadError as error:
        brut = error.partial
    if len(brut) > 2048:
        raise web.HTTPRequestEntityTooLarge(max_size=2048, actual_size=len(brut))
    try:
        data = json.loads(brut)
    except (json.JSONDecodeError, UnicodeDecodeError):
        raise ValueError("Corps JSON invalide.") from None
    if not isinstance(data, dict):
        raise ValueError("Corps JSON invalide.")
    account = request_engine(req).account
    try:
        await account.configure(
            request_engine(req).session,
            data.get("email"),
            data.get("password"),
        )
    except ValueError as error:
        return web.json_response(
            {"ok": False, "message": str(error)}, status=400, headers={"Cache-Control": "no-store"}
        )
    return web.json_response(
        {"ok": True, "message": "Compte Anycubic associé."},
        headers={"Cache-Control": "no-store"},
    )


async def ai_settings(req):
    """Renvoie les réglages IA en JSON ; lève ValueError sans machine ou connexion disponible."""
    engine = request_engine(req)
    if not engine.api or not engine.printer:
        raise ValueError("Connexion en cours")
    async with engine.lock:
        return web.json_response(
            {"settings": await engine.ai_settings()}, headers={"Cache-Control": "no-store"}
        )


async def local_files(req):
    """Renvoie le dossier machine ; lève HTTPNotFound pour une source autre que local ou usb."""
    engine = request_engine(req)
    source = req.match_info["source"]
    if source not in ["local", "usb"]:
        raise web.HTTPNotFound()
    async with engine.lock:
        return web.json_response(
            await engine.read_files(source, req.query.get("path", "/")),
            headers={"Cache-Control": "no-store"},
        )


@contextlib.asynccontextmanager
async def cloud_mutation_operation(engine):
    """Réserve une mutation Cloud du compte sans immobiliser les ordres machine."""
    transport = getattr(engine, "transport", None)
    lock = getattr(transport, "cloud_mutation_lock", None)
    if lock is None:
        raise ValueError("Verrou partagé du compte Cloud indisponible")
    if lock.locked():
        raise ValueError(
            "Une action Cloud est déjà en cours sur ce compte. Réessayez après sa fin."
        )
    async with lock:
        yield


@contextlib.asynccontextmanager
async def command_operation(req, *, require_model=True, bypass_read_lock=False, cloud_only=False):
    """Réserve une requête et sa lecture ; seules les actions Cloud évitent le verrou machine."""
    engine = request_engine(req)
    if engine.command_lock.locked() or (
        not bypass_read_lock and engine.command_request_lock.locked()
    ):
        raise ValueError("Une opération est en cours. Réessayez après sa fin.")
    async with contextlib.AsyncExitStack() as guards:
        if not bypass_read_lock:
            # Réserver la demande sans empêcher pause ou annulation d’atteindre l’envoi.
            await guards.enter_async_context(engine.command_request_lock)
            try:
                await asyncio.wait_for(engine.lock.acquire(), timeout=COMMAND_READ_WAIT_SECONDS)
            except asyncio.TimeoutError:
                raise CommandWaitExpired(
                    "La consultation Anycubic prend trop de temps. Aucune commande envoyée ; réessayez dans quelques secondes."
                ) from None
            guards.callback(engine.lock.release)
        if cloud_only:
            await guards.enter_async_context(cloud_mutation_operation(engine))
        else:
            await guards.enter_async_context(engine.command_lock)
        if req.transport is None or req.transport.is_closing():
            raise ValueError("La demande a été interrompue. Aucune commande envoyée.")
        verify_printer_target(req, engine, require_model=require_model)
        yield


@contextlib.asynccontextmanager
async def storage_upload_operation(req, engine):
    """Sérialise les transferts de stockage Cloud et vérifie leur cible avant le réseau."""
    if engine.upload_lock.locked():
        raise ValueError("Un envoi de fichier est déjà en cours")
    async with engine.upload_lock:
        try:
            await asyncio.wait_for(engine.lock.acquire(), timeout=COMMAND_READ_WAIT_SECONDS)
        except asyncio.TimeoutError:
            raise CommandWaitExpired(
                "La consultation Anycubic prend trop de temps. Aucun fichier envoyé ; réessayez dans quelques secondes."
            ) from None
        try:
            if req.transport is None or req.transport.is_closing():
                raise ValueError("La demande a été interrompue. Aucun fichier envoyé.")
            verify_printer_target(req, engine)
            if not engine.api:
                raise ValueError("Connexion en cours")
        finally:
            engine.lock.release()
        async with cloud_mutation_operation(engine):
            yield


async def command(req):
    """Renvoie le résultat mémorisé par request_id ; rejette une demande invalide sans répéter une commande connue."""
    engine = request_engine(req)
    d = await json_object(req)
    requestid = str(d.pop("request_id", ""))
    valid_id = re.fullmatch(r"[a-zA-Z0-9-]{16,80}", requestid)
    name = d.pop("action", None)
    if not isinstance(name, str):
        raise ValueError("Action invalide.")
    ticket = d.pop("confirmation", None)
    if requestid in engine.commands:
        previous = engine.commands[requestid]
        return web.json_response(previous, status=200 if previous["ok"] else 409)
    if valid_id and (previous := await recorded_command(req, requestid)) is not None:
        return previous
    async with audit_command(req, engine, name, requestid if valid_id else None, d) as audit:
        if not valid_id:
            raise ValueError("Identifiant de commande manquant")
        async with command_operation(
            req,
            require_model=name != "presets",
            bypass_read_lock=name in {"pause", "cancel"},
            cloud_only=name in CLOUD_ONLY_ACTIONS,
        ):
            if requestid in engine.commands:
                audit.clear()
                previous = engine.commands[requestid]
                return web.json_response(previous, status=200 if previous["ok"] else 409)
            if (
                isinstance(name, str)
                and name in SENSITIVE_ACTIONS
                and not consume_action_ticket(req, name, ticket)
            ):
                return web.json_response(
                    {
                        "ok": False,
                        "message": (
                            "Confirmez à nouveau cette action depuis le portail."
                            if os.environ.get("ATELIER3D_INTEGRE") == "1"
                            else "Confirmez à nouveau l’action avec votre mot de passe web."
                        ),
                    },
                    status=403,
                )
            cloud_action = name in CLOUD_ONLY_ACTIONS
            uncertain = {
                "ok": False,
                "message": (
                    "Résultat Cloud inconnu. Actualisez les données du compte avant tout nouvel essai."
                    if cloud_action
                    else "Résultat de la commande inconnu. Vérifiez l’état de l’imprimante avant tout nouvel envoi."
                ),
            }
            sent = False

            async def before_send():
                """Fige la preuve avant l’envoi, car le résultat peut rester incertain."""
                nonlocal sent
                if sent:
                    return
                sent = True
                engine.commands[requestid] = uncertain
                while len(engine.commands) > 200:
                    engine.commands.popitem(last=False)
                if audit:
                    audit["outcome"] = "inconnue"
                    await save_command_event(req, audit)

            dispatch = command_dispatch.set(before_send)
            previous_project = (
                engine.command_project_key() if name in ("print-cloud", "task-reprint") else None
            )
            try:
                message = await engine.action(name, d)
            except Exception as error:
                if not sent:
                    raise
                if isinstance(error, AnycubicOrderRefused):
                    uncertain["reason_code"] = error.code
                    if name in {"feed", "retract"} and getattr(engine, "ace_alerts", None):
                        box = integer(
                            d.get("box", 0), 0, max(0, engine.printer.connected_ace_units - 1)
                        )
                        slot = integer(d.get("slot", 1), 1, 4) - 1 if name == "feed" else None
                        engine.ace_alerts.refusal(box, slot, int(time.time()), str(error.code))
                log_event(
                    OPS_LOG,
                    logging.WARNING,
                    "command_uncertain",
                    message=(
                        "Mutation Cloud transmise, résultat non confirmé ; actualisez les données du compte avant tout nouvel essai"
                        if cloud_action
                        else "Commande transmise, résultat non confirmé ; vérifiez l’état de l’imprimante avant tout nouvel envoi"
                    ),
                    action=name,
                    outcome="inconnue",
                    error_type=type(error).__name__,
                    frames=safe_exception_frames(error),
                )
                engine.event(str(name), "Résultat inconnu")
                return web.json_response(uncertain, status=409)
            finally:
                command_dispatch.reset(dispatch)
            if name == "task-delete-many" and "non confirmé" in message:
                uncertain = {"ok": False, "message": message}
                engine.commands[requestid] = uncertain
                return web.json_response(uncertain, status=409)
            if audit and audit["outcome"] not in REPORTED_OUTCOMES:
                if name in (
                    "axis",
                    "axis-off",
                    "ai-settings",
                    "task-reprint",
                    "light",
                    "idle-settings",
                ):
                    audit["outcome"] = "envoyée"
                else:
                    audit["outcome"] = "acceptée"
            if name in {"dry-stop", "feed", "retract"}:
                alerts = getattr(engine, "ace_alerts", None)
                if alerts is not None:
                    box = integer(
                        d.get("box", 0), 0, max(0, engine.printer.connected_ace_units - 1)
                    )
                    slot = integer(d.get("slot", 1), 1, 4) - 1 if name == "feed" else None
                    alerts.command(name, box, slot, int(time.time()))
                    if name == "dry-stop" and engine.ace_alert_scope is not None:
                        with contextlib.suppress(OSError):
                            await asyncio.to_thread(alerts.save, engine.ace_alert_scope)
            engine.event(str(name), "Acceptée")
            result = {"ok": True, "message": message}
            if name in ("print-cloud", "print-local", "print-usb", "task-reprint") and audit.get(
                "request_id"
            ):
                result["print_reference"] = audit["request_id"]
            if name in ("print-cloud", "task-reprint"):
                gcode_id = (
                    safeget(engine.cloudfiles.get(str(d.get("handle"))), "gcode_id")
                    if name == "print-cloud"
                    else engine.extras.tasks.get(str(d.get("key")), {}).get("gcode_id")
                )
                if tracking := launch_tracking_for_gcode(previous_project, gcode_id):
                    result["print_tracking"] = tracking
            engine.commands[requestid] = result
            while len(engine.commands) > 200:
                engine.commands.popitem(last=False)
            return web.json_response(result)


async def camera(req):
    """Ouvre une session vidéo pour la cible résolue par le serveur."""
    return await camera_sessions.camera(req, request_engine(req), verify_printer_target)


async def camera_presence(req):
    """Renouvelle la présence sur la session de l’imprimante sélectionnée."""
    return await camera_sessions.camera_presence(req, request_engine(req), verify_printer_target)


async def camera_close(req):
    """Retire le spectateur de la session associée à sa cible."""
    return await camera_sessions.camera_close(req, request_engine(req), verify_printer_target)


async def print_preflight(req):
    """Prépare les avertissements de bobines sans envoyer de commande à la machine."""
    engine = request_engine(req)
    data = await json_object(req)
    if not isinstance(data, dict):
        raise ValueError("Métadonnées de filament invalides")
    ensure_firmware_ready(engine.printer)
    if data.get("key"):
        details = await engine.extras.detail(data["key"])
        materials = details.get("materials") or []
        data["materials"] = [row.get("material") or "" for row in materials]
        data["grams"] = [row.get("grams") for row in materials]
        data["colors"] = (
            [
                [int(row["color"][offset : offset + 2], 16) for offset in (1, 3, 5)]
                for row in materials
                if row.get("color")
            ]
            if materials and all(row.get("color") for row in materials)
            else []
        )
    snapshot = engine.snapshot().get("printer") or {}
    warnings = evaluate_preflight(snapshot, data)
    return web.json_response(
        {
            "warnings": warnings,
            "shortfalls": filament_shortfalls(snapshot, data.get("slots", []), data.get("grams")),
        }
    )


async def archived_original(req):
    """Limite les originaux à la machine et à la tâche sélectionnées."""
    selected = request_engine(req)
    if selected.printer is None:
        raise ValueError("Imprimante non disponible")
    task = req.match_info["task"]
    if not re.fullmatch(r"[a-f0-9]{20}", task):
        raise web.HTTPNotFound()
    target = printer_key(selected.printer.id)
    archive = PrintArchive(selected.state_dir)
    if req.method == "GET":
        if digest := req.match_info.get("digest"):
            return archive_download(*await asyncio.to_thread(archive.resolve, target, task, digest))
        rows = await asyncio.to_thread(archive.list, target, task)
        usage = await asyncio.to_thread(archive.usage)
        return web.json_response(
            {"files": rows, **usage}, headers={"Cache-Control": "private, no-store"}
        )
    if req.method == "DELETE":
        await asyncio.to_thread(archive.remove, target, task, req.match_info["digest"])
        return web.json_response({"ok": True})
    if selected.extras is None:
        raise ValueError("Impression historique non disponible")
    known = selected.extras.task(task)
    if str(known.get("print_status")) not in ("2", "3"):
        raise ValueError("Attendez la fin de la tâche avant d’importer un original")
    return await archive_upload(req, archive, target, task)


async def upload(req):
    """Renvoie l’acceptation du transfert dédupliqué ; lève ValueError si invalide, trop gros ou machine indisponible."""
    engine = request_engine(req)
    async with audit_command(req, engine, "upload", None, {}) as audit:
        return await upload_operation(
            req,
            engine,
            audit,
            storage_upload_operation=storage_upload_operation,
            command_operation=command_operation,
        )


async def sample_temperatures(app, selected=None, store=None):
    """Archive seulement les relevés récents ; une mesure de filament exige un nouveau détail Cloud."""
    engine = selected if selected is not None else globals()["engine"]
    history = store if store is not None else app["temperature_history"]
    last_source = None
    last_details = None
    state_dir = getattr(engine, "state_dir", None)
    timeline_path = state_dir / "print-timelines.json" if state_dir else None
    timelines = None
    heat_episodes = set()
    while True:
        try:
            state = engine.snapshot()
            engine.atelier_readings = ajouter_bobines(portal_readings(state), state)
            p = state.get("printer") or {}
            source = max(
                (v for v in [state.get("mqtt_updated_at"), state.get("updated_at")] if v),
                default=None,
            )
            if state.get("ok") and p.get("printer_online") and source and source != last_source:
                stamp = datetime.fromisoformat(source).timestamp()
                if abs(time.time() - stamp) < 120:
                    values = {
                        "nozzle": p.get("curr_nozzle_temp"),
                        "bed": p.get("curr_hotbed_temp"),
                        "ace": p.get("ace_current_temperature"),
                        "nozzle_target": p.get("target_nozzle_temp"),
                        "bed_target": p.get("target_hotbed_temp"),
                        "ace_target": p.get("dry_status_target_temperature")
                        if p.get("dry_status_is_drying")
                        else None,
                    }
                    cloud_stamp, mqtt_stamp = state.get("updated_at"), state.get("mqtt_updated_at")
                    if cloud_stamp != mqtt_stamp:
                        values["source"] = "mqtt" if source == mqtt_stamp else "cloud"
                    details = getattr(engine, "details_updated", None)
                    if details and details != last_details:
                        if abs(time.time() - datetime.fromisoformat(details).timestamp()) < 120:
                            values["ace_boxes"] = ace_readings(p.get("boxes") or [])
                        last_details = details
                    history.add(stamp, values)
                    last_source = source
                    task = safeget(engine.printer, "latest_project._taskid")
                    machine = safeget(engine.printer, "id")
                    delivery = app.get(DELIVERY_KEY)
                    if delivery and delivery.scope and "heat_anomaly" in delivery.config.ace_events:
                        heat_episodes = await deliver_heat_episodes(
                            delivery, p, history.recent(1), stamp, machine, task, heat_episodes
                        )
                    else:
                        heat_episodes.clear()
                    if timeline_path and task and machine:
                        if timelines is None:
                            timelines = await asyncio.to_thread(read_timelines, timeline_path)
                        key = task_key(f"{machine}:{task}")
                        current = timelines.get(key, [])
                        events = observe_timeline(current, p, int(stamp))
                        if events is not current:
                            updated = {**timelines, key: events}
                            if len(updated) > 200:
                                oldest = min(
                                    updated,
                                    key=lambda item: (
                                        updated[item][-1]["time"] if updated[item] else 0
                                    ),
                                )
                                del updated[oldest]
                            await asyncio.to_thread(private_json, timeline_path, updated)
                            timelines = updated
                        engine.print_timeline = (key, events)
            if history.rows and time.monotonic() - history.saved_at >= 60:
                await history.save_async()
        except Exception as error:
            logging.getLogger(__name__).warning(
                "Relevé de température ignoré (%s)", type(error).__name__
            )
        await asyncio.sleep(10)


async def deliver_heat_episodes(delivery, printer, samples, stamp, machine, task, previous):
    """Envoie une alerte par épisode observé par le collecteur, indépendamment des onglets ouverts."""
    episodes = {
        (delivery.scope, machine, task, alert["part"], alert["target"])
        for alert in heat_alerts(printer, samples, stamp)
        if machine and task
    }
    events = [
        PrintEvent(
            hashlib.sha256(json.dumps(["heat_anomaly", *episode, int(stamp)]).encode()).hexdigest(),
            int(stamp),
            "heat_anomaly",
            printer.get("name") or "Imprimante",
            "",
            "",
        )
        for episode in sorted(episodes - previous)
    ]
    if events:
        await delivery.observe(events)
    return episodes


async def temperatures(req):
    """Renvoie les points ou leur CSV sur la même fenêtre ; les jours anciens sont agrégés."""
    hours = integer(req.query.get("hours", 1), 1, 720)
    store = (
        req.app["printer_registry"].history(request_engine(req))
        if "printer_registry" in req.app
        else req.app["temperature_history"]
    )
    if req.query.get("format") == "csv":
        return web.json_response(
            {
                "csv": store.export_csv(hours),
                "hours": hours,
                "resolution_seconds": store.resolution_seconds(hours),
            },
            headers={"Cache-Control": "no-store"},
        )
    return web.json_response(
        {
            "readings": store.recent(hours),
            "hours": hours,
            "retention_hours": 720,
            "interval_seconds": 10,
            "resolution_seconds": store.resolution_seconds(hours),
        },
        headers={"Cache-Control": "no-store"},
    )


async def discord_report_history(start, end):
    """Consulte le compte actif et écarte un relevé traversant une reconnexion."""
    api, token = engine.api, engine.account_token
    if not api or engine.reconnect_required:
        return [], False
    rows, complete = await collect_history(engine.extras, start, end)
    if engine.api is not api or engine.account_token != token or engine.reconnect_required:
        return [], False
    return rows, complete


async def startup(app):
    """Préserve la collecte initiale et initialise le registre des cibles indépendantes."""
    log_event(
        OPS_LOG,
        logging.INFO,
        "application_starting",
        message="Démarrage de l’atelier ; initialisation de la connexion Cloud et des données locales",
        version=APP_VERSION,
    )
    app[MONITORING_KEY] = Monitoring(engine.state_dir)
    try:
        await asyncio.to_thread(purge_abandoned_uploads, engine.state_dir)
    except OSError as error:
        logging.getLogger(__name__).warning(
            "Dossiers d’envoi non inspectés (%s)", type(error).__name__
        )
    with contextlib.suppress(Exception):
        engine.presets = json.loads(pathlib.Path(str(donnees("state/presets.json"))).read_text())
    engine.catalogue_source = True
    app["printer_registry"] = PrinterRegistry(engine, Engine, sample_temperatures, app)
    app["fleet_health"] = FleetHealth()
    engine.notification_delivery = app[DELIVERY_KEY]
    app["poll_task"] = asyncio.create_task(engine.poll())
    app["temperature_history"] = TemperatureHistory()
    app[COMMAND_JOURNAL_KEY] = CommandJournal(engine.state_dir / "command-journal.jsonl")
    engine.command_mqtt = app[COMMAND_MQTT_KEY] = await asyncio.to_thread(
        JournalMQTT, app[COMMAND_JOURNAL_KEY], asyncio.get_running_loop()
    )
    app["temperature_task"] = asyncio.create_task(sample_temperatures(app))


async def cleanup(app):
    """Arrête la collecte, sauvegarde les températures et ferme les connexions."""
    log_event(
        OPS_LOG,
        logging.INFO,
        "application_stopping",
        message="Arrêt demandé ; sauvegarde des relevés et fermeture des connexions",
    )
    registry = app["printer_registry"]
    for selected in [engine, *registry.entries.values()]:
        reconnect = selected.mqtt_reconnect_task
        if reconnect and not reconnect.done():
            reconnect.cancel()
            with contextlib.suppress(asyncio.CancelledError):
                await reconnect
        for task in (selected.camera_expiry_task, selected.camera_close_task):
            if task and not task.done():
                task.cancel()
                with contextlib.suppress(asyncio.CancelledError):
                    await task
    await registry.close()
    app["temperature_task"].cancel()
    with contextlib.suppress(asyncio.CancelledError):
        await app["temperature_task"]
    with contextlib.suppress(OSError):
        await app["temperature_history"].save_async()
    app["poll_task"].cancel()
    with contextlib.suppress(asyncio.CancelledError):
        await app["poll_task"]
    if engine.api:
        engine.api.disconnect_mqtt()
    await app[COMMAND_MQTT_KEY].flush()
    if engine.session:
        await engine.session.close()


async def preview(req):
    """Renvoie une image validée ou None ; lève ValueError si la connexion manque."""
    engine = request_engine(req)
    d = await json_object(req)
    url = None
    async with engine.lock:
        if not engine.api or not engine.printer:
            raise ValueError("Connexion en cours")
        if d.get("source") == "active":
            result = await printer_files.current_preview(engine, d.get("project_key"))
            log_event(
                OPS_LOG,
                logging.DEBUG,
                "active_preview",
                message="Consultation de l’aperçu du projet courant",
                outcome="available" if result.get("image") else "unavailable",
            )
            return web.json_response(result, headers={"Cache-Control": "no-store"})
        if d.get("source") in ["local", "usb"]:
            with contextlib.suppress(ValueError):
                image = await engine.local_preview(
                    d["source"], str(d.get("name", "")), d.get("path", "/")
                )
                if image:
                    return web.json_response(
                        {"image": image}, headers={"Cache-Control": "no-store"}
                    )
        if d.get("source") == "cloud":
            f = engine.cloudfiles.get(str(d.get("handle")))
            if f:
                url = safeget(f, "_thumbnail")
        if not trusted_url(url):
            with contextlib.suppress(TimeoutError):
                projects = await engine.extras.file_preview_projects()
                url = find_project_preview_url(projects, engine.printer.id, str(d.get("name", "")))
    return web.json_response(
        {"image": await download_preview(engine.session, url)},
        headers={"Cache-Control": "no-store"},
    )


app = web.Application(
    middlewares=[operational_requests, access_control, errors, select_printer],
    client_max_size=102 * 1024**2,
)
app.add_routes(
    [
        web.get("/imprimante-api/printers", printers),
        web.get("/imprimante-api/fleet", fleet),
        web.get("/imprimante-api/monitoring", monitoring),
        web.get("/imprimante-api/health", health),
        web.get("/imprimante-api/diagnostic", diagnostic),
        web.get("/imprimante-api/diagnostic/capture", diagnostic_capture),
        web.post("/imprimante-api/diagnostic/capture", diagnostic_capture),
        web.get("/imprimante-api/status", status),
        web.post("/imprimante-api/print/cancel-transfer", cancel_print_transfer),
        web.get("/imprimante-api/maintenance", maintenance),
        web.post("/imprimante-api/maintenance", maintenance),
        web.get("/imprimante-api/nozzle", nozzle),
        web.post("/imprimante-api/nozzle", nozzle),
        web.get("/imprimante-api/plate", plate),
        web.post("/imprimante-api/plate", plate),
        web.get("/imprimante-api/print-queue", print_queue),
        web.post("/imprimante-api/print-queue", print_queue),
        web.get("/imprimante-api/history", history),
        web.post("/imprimante-api/history/read", history_read),
        web.post("/imprimante-api/history/delete", history_delete),
        web.post("/imprimante-api/machine-error/dismiss", machine_error_dismiss),
        web.post("/imprimante-api/account/reconnect", account_reconnect),
        web.post("/imprimante-api/account/configure", account_configure),
        web.get("/imprimante-api/ai-settings", ai_settings),
        web.get("/imprimante-api/temperatures", temperatures),
        web.get("/imprimante-api/files/cloud", files),
        web.get("/imprimante-api/files/{source}", local_files),
        web.post("/imprimante-api/command", command),
        web.post("/imprimante-api/camera-session", camera),
        web.post("/imprimante-api/camera-presence", camera_presence),
        web.post("/imprimante-api/camera-close", camera_close),
        web.get("/imprimante-api/archive/{task}", archived_original, allow_head=False),
        web.post("/imprimante-api/archive/{task}", archived_original),
        web.get("/imprimante-api/archive/{task}/{digest}", archived_original, allow_head=False),
        web.delete("/imprimante-api/archive/{task}/{digest}", archived_original),
        web.post("/imprimante-api/upload", upload),
        web.post("/imprimante-api/preflight", print_preflight),
        web.post("/imprimante-api/preview", preview),
    ]
)
from anycubic.cloud_extras import install as install_extras

install_extras(app, engine)
app.router.add_get("/imprimante-api/journal", command_journal)
app.on_startup.append(startup)
app.on_cleanup.append(cleanup)
install_discord(app, engine.state_dir, history_reader=discord_report_history)
from atelier.web_host import install_static

install_static(app)
if __name__ == "__main__":
    if os.geteuid() == 0:
        raise SystemExit("Le serveur doit être lancé sans privilèges root.")
    if hasattr(time, "tzset"):
        time.tzset()
    try:
        handler = configure_logging()
    except LoggingConfigurationError as error:
        raise SystemExit(str(error)) from None
    log_event(
        OPS_LOG,
        logging.INFO,
        "logging_ready",
        message="Journaux du conteneur configurés",
        version=APP_VERSION,
        log_level=logging.getLevelName(logging.getLogger().level),
        log_format=handler.formatter.output_format,
    )
    web.run_app(
        app,
        host=os.environ.get("HOST", "127.0.0.1"),
        port=int(os.environ.get("PORT", "8080")),
        access_log=None,
        print=None,
    )
