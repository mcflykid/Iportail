"""Réglages de l’atelier présentés dans les notifications privées du portail."""
import asyncio
import json

from aiohttp import web
from notifications.notification_discord import DiscordConfig
from notifications.notification_settings import (
    ALERT_GROUPS, CONFIG_KEY, DELIVERY_KEY, REPORT_CONFIG_KEY, REPORT_KEY,
    SETTINGS_LOCK, _same_destination,
)

ROUTE = "/admin/api/prive/notifications/atelier3d/"


async def reglages(request):
    canal = request.path.removeprefix(ROUTE)
    if canal not in ("alertes", "bilans") or request.query:
        raise web.HTTPNotFound()
    bilan = canal == "bilans"
    delivery = request.app[REPORT_KEY if bilan else DELIVERY_KEY]
    if request.method in ("GET", "HEAD"):
        config = delivery.config
        return web.json_response({
            "configure": bool(config.url), "actif": config.enabled,
            "langue": config.language, "nomFichier": config.include_filename,
            "evenements": list(config.ace_events),
            "choix": [] if bilan else [
                {"id": cle, "nom": nom} for _, _, groupe in ALERT_GROUPS for cle, nom, _ in groupe
            ],
        }, headers={"Cache-Control": "private, no-store"})
    if request.method != "POST":
        raise web.HTTPMethodNotAllowed(request.method, ["GET", "POST"])
    if request.content_type != "application/json":
        raise web.HTTPUnsupportedMediaType()
    try:
        await request.content.readexactly(4097)
    except asyncio.IncompleteReadError as limite:
        octets = limite.partial
    else:
        raise web.HTTPRequestEntityTooLarge(max_size=4096, actual_size=4097)
    try:
        corps = json.loads(octets)
    except (ValueError, UnicodeError):
        raise web.HTTPBadRequest() from None
    if not isinstance(corps, dict):
        raise web.HTTPBadRequest()
    operation = corps.get("operation")
    chemin = request.app[REPORT_CONFIG_KEY if bilan else CONFIG_KEY]
    async with request.app[SETTINGS_LOCK]:
        if operation == "tester" and set(corps) == {"operation"}:
            if not delivery.config.url:
                raise web.HTTPConflict()
            retour = await delivery.test(delivery.config)
            statut = 200 if retour.outcome == "sent" else 429 if retour.status == 429 else 502
            return web.json_response({"ok": statut == 200}, status=statut)
        if operation == "retirer" and set(corps) == {"operation"}:
            config = DiscordConfig()
        elif operation == "enregistrer" and set(corps) <= {
            "operation", "adresse", "actif", "langue", "nomFichier", "evenements"
        }:
            try:
                adresse = corps.get("adresse", "")
                if not isinstance(adresse, str):
                    raise ValueError()
                config = DiscordConfig.parse({
                    "url": adresse.strip() or delivery.config.url, "enabled": corps.get("actif"),
                    "language": corps.get("langue"), "include_filename": False if bilan else corps.get("nomFichier"),
                    "ace_events": [] if bilan else corps.get("evenements"),
                })
                autre = request.app[DELIVERY_KEY if bilan else REPORT_KEY]
                if _same_destination(config.url, autre.config.url):
                    raise web.HTTPConflict()
            except ValueError:
                raise web.HTTPBadRequest() from None
        else:
            raise web.HTTPBadRequest()
        try:
            await delivery.save_config(chemin, config)
        except OSError:
            raise web.HTTPServiceUnavailable() from None
    return web.json_response({"ok": True}, headers={"Cache-Control": "no-store"})
