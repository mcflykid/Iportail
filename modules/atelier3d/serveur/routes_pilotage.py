# SPDX-License-Identifier: GPL-3.0-or-later
import asyncio
from aiohttp import web
from consignes import ACTION_FAMILLE, CIBLES, entier as entier_consigne, famille
from filament_ace import prevol_filament
from releves import objet
from suivi_lancements import LANCEMENTS_SOURCES


def enregistrer_routes_pilotage(app, suivi, journal, reference_admise):
    async def etat_pilotage(req):
        corps = objet(await req.json())
        if set(corps) != {"action"}:
            raise web.HTTPBadRequest()
        return web.json_response(await suivi.lire_etat_pilotage(corps["action"]))

    async def executer(req):
        ordre = objet(await req.json())
        return web.json_response({"resultat": await suivi.executer_commande(ordre)})

    async def prevol_axes(req):
        corps = objet(await req.json())
        if set(corps) != {"action", "choix"}:
            raise web.HTTPBadRequest()
        return web.json_response(await suivi.preparer_axes(corps["action"], corps["choix"]))

    async def executer_axes(req):
        return web.json_response({"resultat": await suivi.executer_axes(objet(await req.json()))})

    app.router.add_post("/pilotage/prevol-axes", prevol_axes)
    app.router.add_post("/pilotage/axes", executer_axes)

    async def prevol_fichier(req):
        corps = objet(await req.json())
        if set(corps) != {"reference"} or not reference_admise(corps["reference"]):
            raise web.HTTPBadRequest()
        return web.json_response(await suivi.preparer_lancement_cloud(corps["reference"]))

    async def lancer_fichier(req):
        ordre = objet(await req.json())
        admises = ("lancer",) if req.path == "/pilotage/lancement-cloud" else LANCEMENTS_SOURCES
        if (ordre.get("action") not in admises or
                not all(reference_admise(ordre.get(champ)) for champ in ("reference", "preuve"))):
            raise web.HTTPBadRequest()
        return web.json_response({"resultat": await suivi.lancer_cloud(ordre)})

    async def prevol_source(req):
        corps = objet(await req.json())
        if (set(corps) != {"action", "reference"} or corps["action"] not in LANCEMENTS_SOURCES
                or not reference_admise(corps["reference"])):
            raise web.HTTPBadRequest()
        return web.json_response(await suivi.preparer_lancement_source(corps["action"], corps["reference"]))

    async def prevol_reglage_ace(req):
        corps = objet(await req.json())
        champs = {"action", "imprimante", "choix"} if corps.get("action") == "modifier-bobine" else {"action", "imprimante"}
        if set(corps) != champs or not reference_admise(corps["imprimante"]):
            raise web.HTTPBadRequest()
        return web.json_response(await suivi.preparer_reglage_ace(corps["action"], corps.get("choix"), corps["imprimante"]))

    async def executer_reglage_ace(req):
        ordre = objet(await req.json())
        if not reference_admise(ordre.get("preuve")):
            raise web.HTTPBadRequest()
        return web.json_response({"resultat": await suivi.executer_reglage_ace(ordre)})

    async def prevol_filament(req):
        corps = objet(await req.json())
        if set(corps) != {"action", "imprimante", "choix"} or not reference_admise(corps["imprimante"]):
            raise web.HTTPBadRequest()
        return web.json_response(await suivi.preparer_filament(corps["action"], corps["choix"], corps["imprimante"]))

    async def executer_filament(req):
        ordre = objet(await req.json())
        if not reference_admise(ordre.get("preuve")):
            raise web.HTTPBadRequest()
        return web.json_response({"resultat": await suivi.executer_filament(ordre)})

    async def prevol_consigne(req):
        corps = objet(await req.json())
        if (set(corps) != {"action", "cible", "valeur"} or corps["cible"] not in CIBLES
                or corps["action"] != ACTION_FAMILLE[famille(corps["cible"])]
                or entier_consigne(corps["valeur"]) is None):
            raise web.HTTPBadRequest()
        return web.json_response(await suivi.preparer_consigne(corps["cible"], corps["valeur"]))

    async def executer_consigne(req):
        ordre = objet(await req.json())
        return web.json_response({"resultat": await suivi.executer_consigne(ordre)})

    async def preparer_modification_cloud(req):
        corps = objet(await req.json())
        session = corps.pop("session", None)
        try:
            plan = await suivi.preparer_modification_cloud(session, corps)
        except ValueError:
            return web.json_response({"etat": "rejetee"}, status=409)
        return web.json_response(plan)

    async def confirmer_modification_cloud(req):
        corps = objet(await req.json())
        if set(corps) != {"session", "jeton"}:
            return web.json_response({"etat": "rejetee"}, status=400)
        resultat = await suivi.confirmer_modification_cloud(corps["session"], corps["jeton"], journal)
        if isinstance(resultat, list):
            return web.json_response({"etat": "lot", "resultats": resultat})
        return web.json_response({"etat": resultat})

    async def noter(req):
        entree = await req.json()
        try:
            await asyncio.to_thread(journal.noter, entree)
        except (OSError, ValueError):
            raise web.HTTPServiceUnavailable() from None
        return web.json_response({"ok": True})

    app.router.add_post("/pilotage/etat", etat_pilotage)
    app.router.add_post("/pilotage/commande", executer)
    app.router.add_post("/pilotage/prevol-cloud", prevol_fichier)
    app.router.add_post("/pilotage/lancement-cloud", lancer_fichier)
    app.router.add_post("/pilotage/prevol-source", prevol_source)
    app.router.add_post("/pilotage/lancement-source", lancer_fichier)
    app.router.add_post("/pilotage/prevol-reglage-ace", prevol_reglage_ace)
    app.router.add_post("/pilotage/reglage-ace", executer_reglage_ace)
    app.router.add_post("/pilotage/prevol-filament", prevol_filament)
    app.router.add_post("/pilotage/filament", executer_filament)
    app.router.add_post("/pilotage/prevol-consigne", prevol_consigne)
    app.router.add_post("/pilotage/consigne", executer_consigne)
    async def marquer_notifications(req):
        corps = objet(await req.json())
        if set(corps) != {"session", "cles"}:
            return web.json_response({"etat": "rejetee"}, status=400)
        etat = await suivi.mutation_notifications(suivi.notifications.marquer_lues, corps["cles"], journal)
        return web.json_response({"etat": etat})

    async def preparer_effacement_notifications(req):
        corps = objet(await req.json())
        if set(corps) != {"session", "cles"}:
            return web.json_response({"etat": "rejetee"}, status=400)
        try:
            return web.json_response(suivi.notifications.preparer_effacement(corps["session"], corps["cles"]))
        except ValueError:
            return web.json_response({"etat": "rejetee"}, status=409)

    async def effacer_notifications(req):
        corps = objet(await req.json())
        if set(corps) != {"session", "jeton"}:
            return web.json_response({"etat": "rejetee"}, status=400)
        etat = await suivi.mutation_notifications(suivi.notifications.confirmer_effacement,
            corps["session"], corps["jeton"], journal)
        return web.json_response({"etat": etat})

    app.router.add_post("/notifications/lire", marquer_notifications)
    app.router.add_post("/notifications/effacer/preparer", preparer_effacement_notifications)
    app.router.add_post("/notifications/effacer", effacer_notifications)
    app.router.add_post("/fichiers-cloud/gestion/preparer", preparer_modification_cloud)
    app.router.add_post("/fichiers-cloud/gestion/confirmer", confirmer_modification_cloud)
    app.router.add_post("/pilotage/journal", noter)
