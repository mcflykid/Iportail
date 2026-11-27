# SPDX-License-Identifier: GPL-3.0-or-later
"""Point d'entrée embarqué : un seul socket privé, détenu par le processus Node."""
import os
import pathlib
import re
import shutil
import sys

from aiohttp import web

from atelier.mesures_portail import cached_readings
from atelier.internal_gateway import InternalGateway
from atelier.web_host import ATELIER_CSP
from notifications.portail_settings import ROUTE as ROUTE_NOTIFICATIONS, reglages as reglages_notifications


def application(mode):
    if mode == "demo":
        from demo import MAINTENANCE, create_demo, demo_portal_readings
        app = create_demo(discord_integre=True)
        lire = demo_portal_readings
        temporaire = app[MAINTENANCE].parent

        async def nettoyer_demo(app):
            shutil.rmtree(temporaire, ignore_errors=True)

        app.on_cleanup.append(nettoyer_demo)
    elif mode == "actif":
        from server import app
        lire = cached_readings
    else:
        raise ValueError("Mode atelier inconnu")

    gateway = InternalGateway(os.environ.get("PORTAIL_INTERNAL_SECRET", ""))

    @web.middleware
    async def interne(request, handler):
        session_id = request.headers.get("X-Iportail-Session", "")
        if not gateway.verify(
            request.method,
            request.raw_path,
            request.headers.get("X-Iportail-Internal-Proof"),
            session_id,
        ):
            raise web.HTTPForbidden(text="Passerelle interne refusée.")
        # Le lecteur du portail passe exclusivement par le socket et la route interne.
        if request.path.startswith("/imprimante-api/portail/"):
            raise web.HTTPNotFound()
        if request.path.startswith(ROUTE_NOTIFICATIONS):
            if not session_id:
                raise web.HTTPUnauthorized()
            return await reglages_notifications(request)
        if request.path in ("/imprimante-api/discord", "/imprimante-api/discord/reports"):
            raise web.HTTPNotFound()
        # L’accès du navigateur est déjà contrôlé par Iportail ; il ne reçoit aucun compte d’atelier.
        if mode == "actif" and request.path in (
            "/login", "/logout", "/imprimante-api/security"
        ):
            raise web.HTTPNotFound()
        if request.path != "/interne/releve":
            return await handler(request)
        if request.method != "GET":
            raise web.HTTPMethodNotAllowed(request.method, ["GET"])
        cle = request.query.get("printer")
        if cle is not None and not re.fullmatch(r"[a-zA-Z0-9_-]{1,64}", cle):
            raise web.HTTPBadRequest()
        if cle and mode == "actif":
            # Le registre active uniquement une machine déjà découverte sur le compte.
            try:
                await request.app["printer_registry"].resolve(cle)
            except web.HTTPConflict:
                raise web.HTTPNotFound() from None
        return web.json_response(lire(request, cle), headers={"Cache-Control": "no-store"})

    async def proteger(request, response):
        response.headers.setdefault("Content-Security-Policy", ATELIER_CSP)

    app.on_response_prepare.append(proteger)
    app.middlewares.insert(0, interne)
    return app


if __name__ == "__main__":
    os.umask(0o077)
    if os.geteuid() == 0:
        raise SystemExit("Le module Atelier requiert un utilisateur sans privilèges.")
    dossier = pathlib.Path(os.environ["ATELIER3D_DONNEES"])
    for nom in ("state", "private"):
        (dossier / nom).mkdir(parents=True, exist_ok=True, mode=0o700)
    web.run_app(application(sys.argv[1]), path=sys.argv[2], access_log=None, print=None)
