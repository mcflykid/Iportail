# SPDX-License-Identifier: GPL-3.0-or-later
"""Validation et exécution des commandes d’une imprimante sélectionnée."""

import json
import logging
import os
import re
import tempfile
import time

from anycubic_cloud_api.data_models.printer_properties import AnycubicMaterialColor
from anycubic_cloud_api.data_models.printing_settings import AnycubicPrintingSettings
from anycubic.print_response import order_msg_id

from atelier.command_journal import command_dispatch, command_mqtt_context, dispatch_command
from imprimante.feed_progress import machine_busy
from imprimante.native_controls import ai_payload, axis_payload
from imprimante.idle_controls import print_limits, set_idle
from imprimante.filament_catalog import editable_materials
from imprimante.print_preflight import (
    ensure_firmware_ready,
    validate_print_indices,
    validate_stored_print_options,
)
from imprimante.printer_values import filepath, integer, now, reported_firmware, safeget
from imprimante.printer_files import invalidate_local_preview
from atelier.operational_logging import log_event
from atelier.developer_signals import stored_trace_context


def slot_indices(target, data):
    """Convertit les numéros de bobines en indices ; renvoie None sans sélection, ValueError si invalide."""
    values = data.get("slots")
    if not values:
        return None
    if not isinstance(values, list) or len(values) > 8:
        raise ValueError("Liste de bobines invalide")
    selected = [integer(v, 1, 8) for v in values]
    p = target.printer
    indices = p.print_slot_numbers_to_indices(selected)
    if hasattr(p, "multi_color_box"):
        validate_print_indices(p, indices)
    return indices


async def execute_command(target, name, d):
    """Renvoie le résultat textuel d’une commande validée ; lève ValueError si interdite ou non acceptée."""
    if name == "presets":
        presets = d.get("presets")
        if not isinstance(presets, list) or len(presets) != 4:
            raise ValueError("Quatre préréglages attendus")
        validated = [
            {
                "name": str(row["name"])[:25],
                "temperature": integer(row["temperature"], 35, 70),
                "hours": integer(row["hours"], 1, 24),
                **(
                    {"humidity_threshold": integer(row["humidity_threshold"], 1, 100)}
                    if row.get("humidity_threshold") not in (None, "")
                    else {}
                ),
            }
            for row in presets
        ]
        target.state_dir.mkdir(mode=0o700, parents=True, exist_ok=True)
        path = target.state_dir / "presets.json"
        fd, temporary = tempfile.mkstemp(prefix=".presets-", dir=path.parent)
        try:
            with os.fdopen(fd, "w", encoding="utf-8") as output:
                json.dump(validated, output)
                output.flush()
                os.fsync(output.fileno())
            os.replace(temporary, path)
        finally:
            if os.path.exists(temporary):
                os.unlink(temporary)
        target.presets = validated
        return "Préréglages enregistrés"
    p = target.printer
    a = target.api
    if not p or not a:
        raise ValueError("Imprimante non connectée")
    if name in [
        "cloud-rename",
        "cloud-move",
        "cloud-delete-many",
        "task-delete-many",
        "task-reprint",
        "calibrate",
        "hardware",
        "assist",
        "screen",
        "factory-reset",
        "task-rate",
        "timelapse",
    ]:
        return await target.extras.action(name, d)
    if name == "idle-settings":
        return await set_idle(target, d)
    if name in {"print-local", "print-usb", "print-cloud"}:
        ensure_firmware_ready(p)
    if "preparation" in d and name != "print-local":
        raise ValueError("Réglages de lancement non disponibles pour cette imprimante.")
    box = integer(d.get("box", 0), 0, max(0, p.connected_ace_units - 1))
    slot = integer(d.get("slot", 1), 1, 4) - 1
    if name in ["axis", "axis-off", "ai-settings"]:
        if not p.is_available or p.latest_project_print_in_progress:
            raise ValueError("Commande indisponible pendant une impression ou une opération")
        from anycubic_cloud_api.data_models.orders import AnycubicProjectOrderRequest

        if name == "axis":
            if 67 not in (target.raw_info.get("type_function_ids") or []):
                raise ValueError("Contrôle des axes non annoncé par l’imprimante")
            payload = axis_payload(d.get("axis"), d.get("direction"), d.get("distance"))
            order = 201
        elif name == "axis-off":
            payload = {}
            order = 1213
        else:
            previous = await target.ai_settings()
            payload = ai_payload(d, previous)
            order = 1243
            target.ai_cache = None
        await dispatch_command(
            a._send_anycubic_order(
                AnycubicProjectOrderRequest(
                    order_id=order, printer_id=p.id, project_id=0, order_data=payload
                )
            )
        )
        return "Commande transmise à Anycubic ; vérifiez son application sur la machine"
    if name in ["pause", "resume", "cancel"]:
        project = await target.verify_active_project(name, d.get("project_key"))
        result = await dispatch_command(getattr(p, name + "_print")(project=project))
    elif name == "light":
        enabled = bool(d["enabled"])
        channel = 2 if p.machine_name == "Anycubic Kobra S1" else p.camera_light_type
        result = await dispatch_command(
            a._send_order_set_light_status(p, enabled, light_type=channel)
        )
        if result is None:
            raise ValueError("La commande d’éclairage n’a pas été acceptée")
        try:
            response = await target.mqtt_replies.ask(
                "light", "query", p.query_camera_light_status, 6
            )
        except ValueError:
            response = {}
        data = response.get("data")
        value = data.get("status", data.get("light")) if isinstance(data, dict) else None
        if (
            response.get("state") == "done"
            and value in (0, 1, "0", "1")
            and bool(int(value)) == enabled
        ):
            return (
                "Éclairage "
                + ("allumé" if enabled else "éteint")
                + " : état confirmé par l’imprimante"
            )
        return "Demande d’éclairage envoyée. Vérifiez son état dans la vidéo."
    elif name in {"dry-start", "dry-stop"}:
        temperature = integer(d["temperature"], 35, 70) if name == "dry-start" else None
        minutes = integer(d["hours"], 1, 24) * 60 if name == "dry-start" else None
        epoch = getattr(a, "measurement_epoch", None)
        if target.measurements.drying_observation(box, epoch) == "pending":
            raise ValueError("Demande de séchage envoyée")
        before_send = command_dispatch.get()

        async def observe_send():
            # La journalisation précède l’intention pour exclure les rapports antérieurs à l’envoi.
            if before_send is not None:
                await before_send()
            target.measurements.start_drying_observation(
                box, epoch, temperature=temperature, minutes=minutes
            )

        token = command_dispatch.set(observe_send)
        try:
            if temperature is not None:
                result = await dispatch_command(
                    p.multi_color_box_drying_start(
                        duration=minutes, target_temp=temperature, box_id=box
                    )
                )
            else:
                result = await dispatch_command(p.multi_color_box_drying_stop(box_id=box))
        except BaseException:
            target.measurements.clear_drying_observation(box)
            raise
        finally:
            command_dispatch.reset(token)
        if result is None or result is False:
            target.measurements.clear_drying_observation(box)
    elif name == "auto-feed":
        result = await dispatch_command(
            p.multi_color_box_set_auto_feed(bool(d["enabled"]), box_id=box)
        )
    elif name in {"feed", "retract"}:
        finish = name == "feed" and bool(d.get("finish", False))
        # « Terminer » ne remplace pas le suivi de l’opération qu’il termine.
        progress = None if finish else getattr(target, "feed_progress", None)
        # Demande du propriétaire (#556) : pas de nouvel ordre de chargement ou de retrait tant que
        # la machine est occupée. « Terminer » reste possible : son rôle n’est pas établi (essai à faire).
        if not finish and machine_busy(p) is None:
            raise ValueError(
                "État de l’imprimante inconnu (hors ligne ?) : chargement et retrait attendent qu’elle se dise au repos."
            )
        if not finish and (
            machine_busy(p) is True
            or p.latest_project_print_in_progress
            or (progress is not None and progress.blocking())
        ):
            raise ValueError(
                "Imprimante occupée : attendez la fin de l’opération en cours avant un nouveau chargement ou retrait."
            )
        if name == "feed":
            operation = p.multi_color_box_feed_filament(slot_index=slot, box_id=box, finish=finish)
        else:
            operation = p.multi_color_box_retract_filament(box_id=box)
        before_send = command_dispatch.get()

        async def track_send():
            # Le suivi commence à l’envoi : un résultat incertain bloque aussi un renvoi immédiat.
            if before_send is not None:
                await before_send()
            if progress is not None:
                progress.follow(str(safeget(p, "key")))
                progress.start(
                    "load" if name == "feed" else "unload", box, slot if name == "feed" else None
                )

        token = command_dispatch.set(track_send)
        try:
            result = await dispatch_command(operation)
        finally:
            command_dispatch.reset(token)
        if (result is None or result is False) and progress is not None:
            progress.cancel()
    elif name == "slot":
        # L’état MQTT du boîtier peut déjà avoir changé depuis l’ouverture du formulaire.
        for ace in safeget(p, "multi_color_box") or []:
            if ace.box_id == box and any(
                spool.index == slot and spool.rfid is True for spool in ace.slots
            ):
                raise ValueError("Les matériaux identifiés par RFID ne peuvent pas être modifiés.")
        color = str(d["color"])
        if not re.fullmatch(r"#[0-9a-fA-F]{6}", color):
            raise ValueError("Couleur invalide")
        material = str(d["material"])
        if material not in editable_materials():
            raise ValueError("Matériau non pris en charge par la commande du dépôt")
        c = AnycubicMaterialColor(*[int(color[i : i + 2], 16) for i in (1, 3, 5)])
        result = await dispatch_command(
            p.multi_color_box_set_slot(slot, slot_color=c, slot_material_type=material, box_id=box)
        )
    elif name == "settings":
        ranges = {
            "print_speed_mode": (0, 10),
            "target_nozzle_temp": (0, 320),
            "target_hotbed_temp": (0, 120),
            "fan_speed_pct": (0, 100),
            "aux_fan_speed_pct": (0, 100),
            "box_fan_level": (0, 100),
            "bottom_layers": (0, 1000),
            "bottom_time": (0, 1000),
            "off_time": (0, 1000),
            "on_time": (0, 1000),
        }
        values = {
            k: integer(v, *ranges[k]) for k, v in d.items() if k in ranges and v not in ["", None]
        }
        if not values:
            raise ValueError("Aucun réglage fourni")
        if not p.latest_project or not p.latest_project_print_in_progress:
            raise ValueError("Ces réglages nécessitent une impression active")
        # Décision du propriétaire (CIBLE.md) : une seule clé de `settings` par ordre 6, comme l’atelier officiel.
        if len(values) > 1:
            raise ValueError("Un seul réglage par commande")
        # Pas de 0 °C pour couper la chauffe : le minimum annoncé par le projet s’applique toujours.
        limits = print_limits(p.latest_project)
        for key in ("target_nozzle_temp", "target_hotbed_temp"):
            if key in values:
                if key not in limits:
                    raise ValueError("Limites de température indisponibles pour cette impression")
                integer(values[key], *limits[key])
        # Sans limite annoncée, la borne 0–100 de `ranges` suffit (#486).
        for key in ("fan_speed_pct", "aux_fan_speed_pct", "box_fan_level"):
            if key in values and key in limits:
                integer(values[key], *limits[key])
        result = await dispatch_command(
            a._send_order_change_print_settings(p, AnycubicPrintingSettings(**values))
        )
    elif name in ["files-local", "files-usb"]:
        await target.read_files("local" if name == "files-local" else "usb", d.get("path"))
        return "Liste reçue de l’imprimante"
    elif name in ["delete-local", "delete-usb", "print-local", "print-usb"]:
        source = "local" if name.endswith("local") else "udisk"
        filename = str(d["name"])
        if not filename or "/" in filename or "\x00" in filename or len(filename) > 255:
            raise ValueError("Nom de fichier invalide")
        kw = {"file_name": filename, "file_path": filepath(d.get("path")).strip("/") or "/"}
        trace = None
        if name.startswith("print"):
            suffix = filename.casefold()
            # Le Slicer confirme ce format depuis la mémoire de la S1. L’USB conserve son propre contrat.
            if (
                source == "local"
                and suffix.endswith(".gcode.3mf")
                and p.machine_name == "Anycubic Kobra S1"
            ):
                file_format = "gcode_3mf"
            elif suffix.endswith(".gcode"):
                file_format = "gcode"
            else:
                raise ValueError(
                    "Le lancement direct de ce format n’est pas encore validé. Utilisez un fichier .gcode tranché pour cette imprimante."
                )
            log_event(
                logging.getLogger("cloud_page.commands"),
                logging.INFO,
                "stored_print_prepared",
                message="Préparation d’une impression depuis le stockage de la machine ; le nom du fichier reste privé",
                action=name,
                storage="local" if source == "local" else "usb",
                file_format=file_format,
                nested=kw["file_path"] != "/",
            )
            if not p.is_available:
                raise ValueError("Imprimante non disponible")
            kw["slot_index_list"] = target.slots(d)
            if "preparation" in d:
                kw["preparation"] = validate_stored_print_options(target, d["preparation"])
            if hasattr(target, "stored_print_trace"):
                # La trace reste attachée à la machine qui a reçu la demande.
                context = command_mqtt_context.get()
                target.stored_print_trace = (
                    p,
                    {
                        "source": source,
                        "format": file_format,
                        "requested_slots": [integer(value, 1, 8) for value in d.get("slots") or []],
                        "prepared_ace_indices": kw["slot_index_list"],
                        "cloud_accepted": None,
                    },
                    context[1].get("request_id") if context else None,
                    target.command_project_key() if context else None,
                    filename,
                    time.monotonic(),
                )
                trace = target.stored_print_trace[1]
        token = stored_trace_context.set(trace)
        try:
            result = await dispatch_command(
                getattr(
                    p, ("delete_" if name.startswith("delete") else "print_") + source + "_file"
                )(**kw)
            )
            if trace is not None:
                trace["cloud_accepted"] = bool(result)
        finally:
            stored_trace_context.reset(token)
    elif name in ["delete-cloud", "print-cloud"]:
        f = target.cloudfiles.get(str(d.get("handle")))
        if f is None:
            raise ValueError("Actualisez la liste des fichiers cloud")
        if name == "delete-cloud":
            result = await dispatch_command(a.delete_file_from_cloud(f.id))
        else:
            if not p.is_available:
                raise ValueError("Imprimante non disponible")
            if f.gcode_id is None or f.gcode_id <= 0:
                raise ValueError("Ce fichier ne dispose pas de G-code cloud")
            result = await dispatch_command(
                p.print_with_cloud_gcode_id(f.gcode_id, target.slots(d))
            )
            if not order_msg_id(result):
                raise ValueError("Anycubic n’a pas confirmé le lancement de l’impression")
    elif name == "rename":
        value = str(d.get("name", "")).strip()
        if not 1 <= len(value) <= 64:
            raise ValueError("Nom entre 1 et 64 caractères")
        result = await dispatch_command(a.set_printer_name(p, value))
    elif name == "firmware":
        if not p.is_available:
            raise ValueError("Imprimante non disponible")
        firmware, _ = reported_firmware(p, getattr(target, "raw_info", None))
        if safeget(firmware, "update_available") is not True:
            raise ValueError("Aucune mise à jour de l’imprimante n’est proposée par Anycubic")
        result = await dispatch_command(p.update_printer_firmware())
    elif name == "ace-firmware":
        if not p.is_available:
            raise ValueError("Imprimante non disponible")
        _, versions = reported_firmware(p, getattr(target, "raw_info", None))
        if box >= len(versions):
            raise ValueError("Version de l’ACE non reçue. Actualisez les informations.")
        fw = versions[box]
        if safeget(fw, "update_available") is not True:
            raise ValueError("Aucune mise à jour de cet ACE n’est proposée par Anycubic")
        result = await dispatch_command(p.update_printer_multi_color_box_firmware(box_id=box))
    elif name == "query":
        await target.refresh_printer_details()
        target.updated = now()
        target.ok = True
        target.error = None
        result = True
    elif name == "mqtt-on":
        owner = target.fleet_registry.default if getattr(target, "fleet_registry", None) else target
        owner.transport.mqtt_enabled = True
        owner.mqtt_start()
        return "Connexion MQTT du compte demandée"
    elif name == "mqtt-off":
        owner = target.fleet_registry.default if getattr(target, "fleet_registry", None) else target
        owner.transport.mqtt_enabled = False
        a.disconnect_mqtt()
        return "Déconnexion MQTT du compte demandée"
    else:
        raise ValueError("Commande inconnue")
    if result is None or result is False:
        raise ValueError("Aucune commande acceptée par le moteur Anycubic")
    if name in {"delete-local", "delete-usb"}:
        invalidate_local_preview(
            target,
            "local" if name == "delete-local" else "usb",
            filename,
            kw["file_path"],
        )
    return "Commande acceptée par Anycubic ; confirmation machine en attente"
