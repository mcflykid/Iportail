# SPDX-License-Identifier: GPL-3.0-or-later
import asyncio
import base64
import json
import os
import re
import time
from contextlib import suppress
from datetime import datetime
from urllib.parse import quote, unquote
import aiohttp
from aiohttp import web
from atelier.dossiers import donnees
from atelier.identifiants_coffre import IdentifiantsCoffre
from archives_thermiques import ArchivesThermiques
from camera_agora import CameraAgora
from entretien import CarnetEntretien, CarnetModifie, fibre_chargee
from envoi_fichier_cloud import MAX_OCTETS
from fiches_filament import FABRICANT, ID as ID_FICHE_FILAMENT, TAILLE_REQUETE, FichesFilament
from atelier.coffre_filaments import ouvrir_canal_filaments
from fichiers_cloud import entier
from fichiers_imprimante import SOURCES as SOURCES_IMPRIMANTE
from journal_commandes import JournalCommandes
from originaux import ArchiveOriginaux, ArchivePleine, nom_original
from pilotage import identifiant
from releves import chiffre, objet
from tendances import PERIODES
from routes_pilotage import enregistrer_routes_pilotage


class CibleAceObsoletee(ValueError):
    pass


def lire_bobines_cible(suivi, fiches, imprimante):
    try:
        compte, machine = suivi.contexte_filaments(imprimante)
    except ValueError:
        raise CibleAceObsoletee("Cible de bobines obsolète") from None
    return fiches.lire_bobines(compte, machine)


def modifier_bobine_cible(suivi, fiches, corps):
    if not isinstance(corps, dict) or not isinstance(corps.get("imprimante"), str):
        raise ValueError("Cible de bobines requise")
    try:
        compte, machine = suivi.contexte_filaments(corps["imprimante"])
    except ValueError:
        raise CibleAceObsoletee("Cible de bobines obsolète") from None
    action = corps.get("action")
    if action == "creer-bobine" and set(corps) == {"action", "imprimante", "nom", "matiere", "stock_g"}:
        identifiant = fiches.creer_bobine(compte, machine,
                                          {k: corps[k] for k in ("nom", "matiere", "stock_g")})
    elif action == "deplacer-bobine" and set(corps) == {"action", "imprimante", "id", "boitier", "case"}:
        fiches.deplacer_bobine(compte, machine, corps["id"], corps["boitier"], corps["case"])
        identifiant = corps["id"]
    elif action == "modifier-stock-bobine" and set(corps) == {"action", "imprimante", "id", "stock_g"}:
        fiches.modifier_stock_bobine(compte, machine, corps["id"], corps["stock_g"])
        identifiant = corps["id"]
    else:
        raise ValueError("Action bobine invalide")
    return {"id": identifiant, "imprimante": corps["imprimante"]}


def lire_reglages_cible(suivi, fiches, imprimante):
    try:
        compte, machine = suivi.contexte_filaments(imprimante)
    except ValueError:
        raise CibleAceObsoletee("Cible ACE obsolète") from None
    return {"imprimante": imprimante, **fiches.lire_reglages_ace(compte, machine)}


def modifier_reglages_cible(suivi, fiches, corps):
    if not isinstance(corps, dict) or not isinstance(corps.get("imprimante"), str):
        raise ValueError("Cible ACE requise")
    try:
        compte, machine = suivi.contexte_filaments(corps["imprimante"])
    except ValueError:
        raise CibleAceObsoletee("Cible ACE obsolète") from None
    reglages = {k: v for k, v in corps.items() if k != "imprimante"}
    return {"imprimante": corps["imprimante"], **fiches.modifier_reglages_ace(compte, machine, reglages)}


async def creer_application(creer_suivi, journal_mqtt):
    coffre_compte = IdentifiantsCoffre.ouvrir() if os.environ.get("ATELIER3D_COMPTE_COFFRE") == "1" else None
    session = aiohttp.ClientSession(timeout=aiohttp.ClientTimeout(total=10),
                                    skip_auto_headers={"User-Agent"})
    dossier_prive = donnees("private")
    coffre_fiches = ouvrir_canal_filaments()
    fiches = FichesFilament(dossier_prive, coffre=coffre_fiches)
    suivi = creer_suivi(session, ArchivesThermiques(dossier_prive), fiches,
                  coffre_compte=coffre_compte, dossier_selection=dossier_prive)
    originaux = ArchiveOriginaux(dossier_prive)
    carnet = CarnetEntretien(dossier_prive)
    app = web.Application(client_max_size=TAILLE_REQUETE)
    if coffre_fiches is not None:
        # Le lecteur garde les autres fonctions disponibles si la reprise des fiches est interrompue.
        try:
            await asyncio.to_thread(fiches.lire)
        except (OSError, ValueError):
            pass

        async def fermer_coffre_fiches(_app):
            coffre_fiches.fermer()

        app.on_cleanup.append(fermer_coffre_fiches)
    commandes_actives = os.environ.get("ATELIER3D_COMMANDES") == "1"
    journal = JournalCommandes(dossier_prive)
    camera = suivi.camera = CameraAgora(journal, journal_mqtt)

    def reference_admise(reference):
        return isinstance(reference, str) and re.fullmatch(r"[a-f0-9]{32}", reference)

    async def action_camera(req):
        action = req.match_info["action"]
        corps = objet(await req.json())
        champs = {"session", "lecteur", "imprimante"} if action == "ouvrir" else {"session", "lecteur"}
        if req.query or set(corps) != champs or any(
                not isinstance(corps[champ], str) or not re.fullmatch(
                    r"[a-f0-9]{64}" if champ == "session" else r"[a-f0-9]{32}", corps[champ]) for champ in champs):
            return web.json_response({"etat": "invalide"}, status=400)
        session_id, lecteur = corps["session"], corps["lecteur"]
        if action == "ouvrir":
            etat, parametres = await suivi.ouvrir_camera(session_id, lecteur, corps["imprimante"])
            return web.json_response({"etat": etat, **({"session" if etat == "ouverte" else "echec": parametres}
                                                       if parametres else {})})
        if action == "diagnostic":
            etat, etapes = await camera.diagnostic(session_id, lecteur)
            return web.json_response({"etat": etat, "diagnostic": etapes})
        etat = await (camera.maintenir(session_id, lecteur) if action == "presence" else camera.fermer(session_id, lecteur))
        return web.json_response({"etat": etat})

    async def lire_journal(_):
        try:
            lignes = await asyncio.to_thread(journal.lire)
        except (OSError, ValueError):
            return web.json_response({"journal": []}, status=503)
        if not commandes_actives:
            lignes = [ligne for ligne in lignes if ligne["action"] in ("ouvrir-camera", "fermer-camera")]
        return web.json_response({"journal": lignes})

    async def couper_camera(_):
        await camera.arreter()

    app.router.add_post(r"/camera/{action:ouvrir|presence|fermer|diagnostic}", action_camera)
    app.router.add_get("/pilotage/journal", lire_journal, allow_head=False)
    app.on_shutdown.append(couper_camera)

    async def lire_filaments(req):
        reference = req.query.get("ref")
        imprimante = req.query.get("imprimante")
        if (set(req.query) - {"ref", "imprimante"} or
                reference is not None and not ID_FICHE_FILAMENT.fullmatch(reference) or
                imprimante is not None and not re.fullmatch(r"[a-f0-9]{32}", imprimante)):
            raise web.HTTPBadRequest()
        if reference is None and imprimante is None and req.query:
            raise web.HTTPBadRequest()
        try:
            if imprimante is None:
                locales = await asyncio.to_thread(fiches.lire)
                bobines = None
            else:
                async with suivi.lock:
                    bobines = await asyncio.to_thread(lire_bobines_cible, suivi, fiches, imprimante)
                    locales = await asyncio.to_thread(fiches.lire)
        except CibleAceObsoletee:
            raise web.HTTPConflict() from None
        except (OSError, ValueError):
            raise web.HTTPServiceUnavailable() from None
        fabricants = [{k: v for k, v in fiche.items() if k != "skus"} for fiche in FABRICANT]
        if reference is None:
            return web.json_response({"fiches": [{"id": f["id"], "nom": f["nom"], "locale": True} for f in locales] +
                                               [{"id": f["id"], "nom": f["nom"], "locale": False} for f in fabricants],
                                     **({"bobines": bobines, "imprimante": imprimante} if bobines is not None else {})})
        for fiche in fabricants:
            if fiche["id"] == reference:
                return web.json_response(fiche)
        for fiche in locales:
            if fiche["id"] == reference:
                return web.json_response({**fiche, "locale": True})
        raise web.HTTPNotFound()

    async def modifier_filaments(req):
        if req.query:
            raise web.HTTPBadRequest()
        try:
            corps = await req.json()
            action = corps.get("action") if isinstance(corps, dict) else None
            if action in ("creer-bobine", "deplacer-bobine", "modifier-stock-bobine"):
                async with suivi.lock:
                    return web.json_response(await asyncio.to_thread(modifier_bobine_cible, suivi, fiches, corps))
            else:
                identifiant = await asyncio.to_thread(fiches.modifier, corps)
        except CibleAceObsoletee:
            raise web.HTTPConflict() from None
        except ValueError:
            raise web.HTTPBadRequest() from None
        except OSError:
            raise web.HTTPServiceUnavailable() from None
        return web.json_response({"id": identifiant})

    app.router.add_get("/filaments", lire_filaments, allow_head=False)
    app.router.add_post("/filaments/modifier", modifier_filaments)

    async def lire_reglages_ace(req):
        imprimante = req.query.get("imprimante")
        if len(req.query) != 1 or not re.fullmatch(r"[a-f0-9]{32}", imprimante or ""):
            raise web.HTTPBadRequest()
        try:
            async with suivi.lock:
                reglages = await asyncio.to_thread(lire_reglages_cible, suivi, fiches, imprimante)
            return web.json_response(reglages)
        except CibleAceObsoletee:
            raise web.HTTPConflict() from None
        except (OSError, ValueError):
            raise web.HTTPServiceUnavailable() from None

    async def modifier_reglages_ace(req):
        if req.query:
            raise web.HTTPBadRequest()
        try:
            corps = await req.json()
            async with suivi.lock:
                reglages = await asyncio.to_thread(modifier_reglages_cible, suivi, fiches, corps)
            return web.json_response(reglages)
        except CibleAceObsoletee:
            raise web.HTTPConflict() from None
        except ValueError:
            raise web.HTTPBadRequest() from None
        except OSError:
            raise web.HTTPServiceUnavailable() from None

    app.router.add_get("/ace/reglages", lire_reglages_ace, allow_head=False)
    app.router.add_post("/ace/reglages/modifier", modifier_reglages_ace)
    if commandes_actives:
        enregistrer_routes_pilotage(app, suivi, journal, reference_admise)

    async def lecture(_):
        return web.json_response(await suivi.actualiser())

    async def lire_diagnostic(req):
        if req.query:
            raise web.HTTPBadRequest()
        return web.json_response(suivi.diagnostic())

    async def lire_micrologiciel(req):
        if req.query:
            raise web.HTTPBadRequest()
        return web.json_response(await suivi.lire_micrologiciel())

    async def actualiser_appareil(req):
        corps = objet(await req.json())
        if set(corps) != {"imprimante"} or not reference_admise(corps["imprimante"]):
            raise web.HTTPBadRequest()
        action = suivi.consulter_ia if req.path == "/appareil/lire-ia" else suivi.sonder_appareil
        if not await action(corps["imprimante"]):
            raise web.HTTPConflict()
        return web.json_response({"ok": True})

    async def actualiser_apercu(req):
        corps = objet(await req.json())
        if set(corps) != {"ref"} or not reference_admise(corps["ref"]):
            raise web.HTTPBadRequest()
        if corps["ref"] != suivi.reference_apercu() or not await suivi.lire_apercu(corps["ref"]):
            raise web.HTTPConflict()
        return web.json_response({"ok": True})

    if commandes_actives:
        app.router.add_post("/appareil/actualiser", actualiser_appareil)
        app.router.add_post("/appareil/lire-ia", actualiser_appareil)
        app.router.add_post("/apercu-impression/actualiser", actualiser_apercu)

    async def progression_micrologiciel(req):
        if set(req.query) != {"imprimante"} or req.query["imprimante"] != suivi.selection:
            raise web.HTTPConflict()
        lignes = suivi.versions.lire(time.monotonic())
        disponible = suivi.etat == "disponible" and bool(lignes)
        return web.json_response({"etat": "disponible" if disponible else "indisponible",
                                  "appareils": lignes if disponible else []})

    async def timelapses(req):
        if (set(req.query) != {"imprimante", "page", "recherche"}
                or not re.fullmatch(r"[1-9][0-9]{0,2}", req.query["page"]) or len(req.query["recherche"]) > 80):
            raise web.HTTPBadRequest()
        if req.query["imprimante"] != suivi.selection or suivi.etat != "disponible":
            raise web.HTTPConflict()
        return web.json_response(suivi.videos.page(int(req.query["page"]), req.query["recherche"]))

    app.router.add_get("/micrologiciel/progression", progression_micrologiciel, allow_head=False)
    app.router.add_get("/camera/timelapses", timelapses, allow_head=False)

    async def lancer_capture(req):
        if req.query or objet(await req.json()):
            return web.json_response({"etat": "invalide"}, status=400)
        if not suivi.cible:
            return web.json_response({"etat": "sans_imprimante"}, status=409)
        suivi.capture.demarrer(suivi.cible[0])
        return web.json_response({"etat": "demarree"})

    async def apercu(req):
        reference = req.query.get("ref", "")
        if len(req.query) != 1 or not re.fullmatch(r"[a-f0-9]{32}", reference):
            return web.json_response({}, status=400)
        apercu = await suivi.lire_apercu(reference, interroger_machine=False)
        if not apercu:
            return web.json_response({}, status=404)
        format_image, image = apercu
        return web.json_response({"format": format_image, "image": base64.b64encode(image).decode("ascii")})

    async def impressions(req):
        ref = req.query.get("imprimante", "")
        page = chiffre(req.query.get("page"))
        debut, fin = req.query.get("du"), req.query.get("au")
        avec_dates = debut is not None or fin is not None
        if (len(req.query) != (4 if avec_dates else 2) or not re.fullmatch(r"[a-f0-9]{32}", ref)
                or page is None or not 1 <= page <= 1000):
            raise web.HTTPBadRequest()
        if avec_dates:
            try:
                if not re.fullmatch(r"[0-9]{4}-[0-9]{2}-[0-9]{2}", debut or "") or not re.fullmatch(
                        r"[0-9]{4}-[0-9]{2}-[0-9]{2}", fin or "") or datetime.fromisoformat(debut).date().isoformat() != debut or datetime.fromisoformat(fin).date().isoformat() != fin or debut > fin:
                    raise ValueError()
            except ValueError:
                raise web.HTTPBadRequest() from None
        return web.json_response(await suivi.lire_historique(ref, page, debut, fin))

    async def noter_historique(req):
        if req.query:
            raise web.HTTPBadRequest()
        demande = objet(await req.json())
        if (set(demande) != {"reference", "note"} or not re.fullmatch(r"[a-f0-9]{32}", demande.get("reference", ""))
                or type(demande.get("note")) is not int or not 1 <= demande["note"] <= 5):
            raise web.HTTPBadRequest()
        resultat = await suivi.noter_historique(demande["reference"], demande["note"])
        return web.json_response(resultat, status=200 if resultat["etat"] == "disponible" else 409)

    async def notifications(req):
        ref = req.query.get("imprimante", "")
        page = chiffre(req.query.get("page"))
        if len(req.query) != 2 or not re.fullmatch(r"[a-f0-9]{32}", ref) or page is None or not 1 <= page <= 250:
            raise web.HTTPBadRequest()
        return web.json_response(await suivi.lire_notifications(ref, page))

    async def notifications_centre(req):
        return web.json_response(await suivi.lire_notifications_centre())

    async def tendances(req):
        ref = req.query.get("imprimante", "")
        jours = chiffre(req.query.get("jours"))
        if len(req.query) != 2 or not re.fullmatch(r"[a-f0-9]{32}", ref) or jours not in PERIODES:
            raise web.HTTPBadRequest()
        return web.json_response(await suivi.lire_tendances(ref, jours))

    async def detail_impression(req):
        reference = req.query.get("ref", "")
        if len(req.query) != 1 or not re.fullmatch(r"[a-f0-9]{32}", reference):
            raise web.HTTPBadRequest()
        return web.json_response(await suivi.lire_detail_historique(reference))

    async def servir_entretien(req):
        imprimante = req.query.get("imprimante")
        instant = entier(req.query.get("instant"), 4_102_444_800)
        jour = req.query.get("jour", "")
        if (len(req.query) != 3 or not reference_admise(imprimante) or instant is None
                or not re.fullmatch(r"[0-9]{4}-[0-9]{2}-[0-9]{2}", jour)):
            raise web.HTTPBadRequest()
        try:
            datetime.fromisoformat(jour)  # rejette un jour inexistant, par exemple le 31 février
        except ValueError:
            raise web.HTTPBadRequest() from None
        modification = req.method == "POST"
        try:
            if modification and (req.content_length is None or req.content_length > 4096):
                raise web.HTTPBadRequest()
            demande = await req.json() if modification else None
        except ValueError:
            raise web.HTTPBadRequest() from None
        async with suivi.lock:
            cle = suivi.cle_entretien(imprimante)
            if not cle:
                raise web.HTTPNotFound()
            fibre = fibre_chargee(suivi.releves.ace, time.time())
            try:
                if modification:
                    resultat = await asyncio.to_thread(carnet.modifier, cle, demande, suivi.cumuls_entretien, instant, jour,
                                                        fibre=fibre)
                else:
                    resultat = await asyncio.to_thread(carnet.lire, cle, suivi.cumuls_entretien, jour, fibre=fibre)
            except (CarnetModifie, BlockingIOError):
                raise web.HTTPConflict() from None
            except OSError:
                raise web.HTTPServiceUnavailable() from None
            except ValueError:
                if modification:
                    raise web.HTTPBadRequest() from None
                raise web.HTTPServiceUnavailable() from None
        return web.json_response(resultat, dumps=lambda vue: json.dumps(vue, ensure_ascii=False, separators=(",", ":")))

    async def servir_originaux(req):
        action = req.match_info.get("action")
        ecriture = action in ("depot", "retirer")
        if ecriture and not commandes_actives:
            raise web.HTTPForbidden()
        reference = req.query.get("ref", "")
        original = req.query.get("original", "")
        vise_original = action in ("telechargement", "retirer")
        if (len(req.query) != (2 if vise_original else 1) or not reference_admise(reference)
                or vise_original and not re.fullmatch(r"[a-f0-9]{64}", original)):
            raise web.HTTPBadRequest()
        autorisation = suivi.autoriser_original(reference)
        if not autorisation:
            raise web.HTTPNotFound()
        cle, admis = autorisation

        try:
            if action is None:
                return web.json_response(originaux.lister(cle))
            if action == "depot":
                nom = nom_original(unquote(req.headers.get("X-Atelier-Fichier", ""), errors="strict"))
                taille = req.content_length
                if (not nom or type(taille) is not int or not 1 <= taille <= MAX_OCTETS
                        or req.content_type != "application/octet-stream" or req.headers.get("Content-Encoding")):
                    raise web.HTTPBadRequest()
                async with asyncio.timeout(170):
                    await originaux.deposer(cle, nom, taille, req.content.iter_chunked(64 * 1024), admis)
                return web.json_response({"etat": "archive"})
            if action == "retirer":
                if await req.json() != {}:
                    raise web.HTTPBadRequest()
                if not admis():
                    raise web.HTTPNotFound()
                originaux.retirer(cle, original)
                return web.json_response({"etat": "retire"})
            return await telecharger_original(req, cle, original, admis)
        except FileNotFoundError:
            raise web.HTTPNotFound() from None
        except (ArchivePleine, BlockingIOError):
            raise web.HTTPConflict() from None
        except ValueError:
            raise web.HTTPBadRequest() from None
        except (OSError, aiohttp.ClientError):
            raise web.HTTPServiceUnavailable() from None

    async def telecharger_original(req, cle, original, admis):
        meta, source = originaux.ouvrir(cle, original)
        nom = quote(meta["nom"], safe="")
        reponse = web.StreamResponse(headers={
            "Content-Type": "application/octet-stream", "Content-Length": str(meta["octets"]),
            "Content-Disposition": f"attachment; filename=\"original\"; filename*=UTF-8''{nom}",
        })
        try:
            async with asyncio.timeout(85):
                with source:
                    await reponse.prepare(req)
                    for bloc in iter(lambda: source.read(64 * 1024), b""):
                        if not admis():
                            raise ConnectionResetError("Fiche indisponible")
                        await reponse.write(bloc)
                    await reponse.write_eof()
        except OSError:
            if not reponse.prepared:
                raise
            if req.transport:
                req.transport.close()
        return reponse

    def reference_fichier(req):
        reference = req.query.get("ref", "")
        if len(req.query) != 1 or not re.fullmatch(r"[a-f0-9]{32}", reference):
            raise web.HTTPBadRequest()
        return reference

    async def apercu_fichier(req):
        image = await suivi.lire_apercu_fichier(reference_fichier(req))
        if not image:
            raise web.HTTPNotFound()
        return web.json_response({"png": base64.b64encode(image).decode("ascii")})

    async def envoi_fichier(req):
        if not commandes_actives:
            raise web.HTTPForbidden()
        return web.json_response(await suivi.envoi_fichier_cloud(req, dossier_prive))

    async def telechargement_fichier(req):
        return await suivi.telecharger_fichier(reference_fichier(req), req)

    async def fichiers_cloud(req):
        ref = req.query.get("dossier", "")
        page = chiffre(req.query.get("page"))
        recherche, tri = req.query.get("q"), req.query.get("tri")
        filtres = len(req.query) == 4 and recherche is not None and len(recherche) <= 100 and not re.search(r"[\x00-\x1f\x7f]", recherche) and tri in ("nom", "taille", "date", "duree")
        if (len(req.query) not in (2, 4) or (len(req.query) == 4 and not filtres)
                or not re.fullmatch(r"(?:racine|[a-f0-9]{32})", ref)
                or page is None or not 1 <= page <= 1000):
            raise web.HTTPBadRequest()
        return web.json_response(await suivi.lire_fichiers(ref, page, recherche or "", tri))

    def reference_stockage_imprimante(req, champ, racine=False, avec_filtres=False):
        source, ref = req.query.get("source"), req.query.get(champ, "")
        filtres = (avec_filtres and len(req.query) == 4 and req.query.get("q") is not None
                   and len(req.query["q"]) <= 100 and not re.search(r"[\x00-\x1f\x7f]", req.query["q"])
                   and req.query.get("tri") in ("nom", "taille", "date", "duree"))
        if (len(req.query) not in ((2, 4) if avec_filtres else (2,))
                or len(req.query) == 4 and not filtres or source not in SOURCES_IMPRIMANTE
                or not (racine and ref == "racine") and not re.fullmatch(r"[a-f0-9]{32}", ref)):
            raise web.HTTPBadRequest()
        return source, ref

    async def fichiers_imprimante(req):
        source, ref = reference_stockage_imprimante(req, "dossier", racine=True, avec_filtres=True)
        if req.method == "GET":
            return web.json_response(await suivi.lire_cache_stockage_imprimante(
                source, ref, req.query.get("q", ""), req.query.get("tri", "nom")))
        if not commandes_actives:
            raise web.HTTPForbidden()
        return web.json_response(await suivi.lire_stockage_imprimante(
            source, ref, req.query.get("q", ""), req.query.get("tri", "nom")))

    async def apercu_imprimante(req):
        source, ref = reference_stockage_imprimante(req, "ref")
        if req.method == "GET":
            apercu = await suivi.lire_cache_apercu_imprimante(source, ref)
        else:
            if not commandes_actives:
                raise web.HTTPForbidden()
            apercu = await suivi.lire_apercu_imprimante(source, ref)
        if not apercu:
            raise web.HTTPNotFound()
        format_image, image = apercu
        return web.json_response({"format": format_image, "image": base64.b64encode(image).decode("ascii")})

    async def preparer_suppression_imprimante(req):
        if not commandes_actives:
            raise web.HTTPForbidden()
        corps = objet(await req.json())
        if (set(corps) != {"session", "source", "reference"} or corps["source"] not in SOURCES_IMPRIMANTE
                or not isinstance(corps["session"], str) or not re.fullmatch(r"[a-f0-9]{64}", corps["session"])
                or not isinstance(corps["reference"], str) or not re.fullmatch(r"[a-f0-9]{32}", corps["reference"])):
            raise web.HTTPBadRequest()
        plan = await suivi.preparer_suppression_imprimante(corps["session"], corps["source"], corps["reference"])
        return web.json_response(plan, status=200 if plan else 409)

    async def confirmer_suppression_imprimante(req):
        if not commandes_actives:
            raise web.HTTPForbidden()
        corps = objet(await req.json())
        if (set(corps) != {"session", "jeton"}
                or not isinstance(corps["session"], str) or not re.fullmatch(r"[a-f0-9]{64}", corps["session"])
                or not isinstance(corps["jeton"], str) or not re.fullmatch(r"[a-f0-9]{32}", corps["jeton"])):
            raise web.HTTPBadRequest()
        resultat = await suivi.supprimer_fichier_imprimante(corps["session"], corps["jeton"], journal)
        return web.json_response({"etat": resultat})

    async def preparer_renommage(req):
        if not commandes_actives:
            raise web.HTTPForbidden()
        corps = objet(await req.json())
        if (set(corps) != {"session", "nom"} or not isinstance(corps["nom"], str) or len(corps["nom"]) > 256
                or not isinstance(corps["session"], str) or not re.fullmatch(r"[a-f0-9]{64}", corps["session"])):
            raise web.HTTPBadRequest()
        plan = await suivi.preparer_renommage(corps["session"], corps["nom"])
        return web.json_response(plan, status=200 if plan else 409)

    async def confirmer_renommage(req):
        if not commandes_actives:
            raise web.HTTPForbidden()
        corps = objet(await req.json())
        if (set(corps) != {"session", "jeton"}
                or not isinstance(corps["session"], str) or not re.fullmatch(r"[a-f0-9]{64}", corps["session"])
                or not isinstance(corps["jeton"], str) or not re.fullmatch(r"[a-f0-9]{32}", corps["jeton"])):
            raise web.HTTPBadRequest()
        resultat = await suivi.renommer_imprimante(corps["session"], corps["jeton"], journal)
        return web.json_response({"etat": resultat})

    async def compte(req):
        data = objet(await req.json())
        ok = await suivi.associer(data.get("email"), data.get("password"))
        return web.json_response({"ok": ok}, status=200 if ok else 422)

    async def reconnexion(_):
        ok = await suivi.reconnecter()
        return web.json_response({"ok": ok}, status=200 if ok else 422)

    async def imprimante(req):
        data = objet(await req.json())
        try:
            ok = await suivi.selectionner(data.get("id"))
        except OSError:
            return web.json_response({"ok": False}, status=503)
        return web.json_response({"ok": ok}, status=200 if ok else 422)

    async def conserver_temperatures(_):
        async def entretenir_archive():
            while True:
                await suivi.archiver_temperatures()
                await asyncio.sleep(60)

        tache = asyncio.create_task(entretenir_archive())
        try:
            yield
        finally:
            tache.cancel()
            with suppress(asyncio.CancelledError):
                await tache
            await suivi.arreter_mqtt()
            await suivi.archiver_temperatures()
            await session.close()
            if coffre_compte is not None:
                coffre_compte.fermer()

    app.router.add_get("/etat", lecture, allow_head=False)
    app.router.add_get("/diagnostic", lire_diagnostic, allow_head=False)
    app.router.add_get("/micrologiciel", lire_micrologiciel, allow_head=False)
    app.router.add_post("/diagnostic/capture", lancer_capture)
    app.router.add_get("/apercu-impression", apercu, allow_head=False)
    app.router.add_get("/historique", impressions, allow_head=False)
    app.router.add_post("/historique/note", noter_historique)
    app.router.add_get("/tendances", tendances, allow_head=False)
    app.router.add_get("/notifications", notifications, allow_head=False)
    app.router.add_get("/notifications-centre", notifications_centre, allow_head=False)
    app.router.add_get("/historique/detail", detail_impression, allow_head=False)
    app.router.add_get("/entretien", servir_entretien, allow_head=False)
    app.router.add_post("/entretien/modifier", servir_entretien)
    app.router.add_get("/historique/originaux", servir_originaux, allow_head=False)
    app.router.add_get(r"/historique/originaux/{action:telechargement}", servir_originaux, allow_head=False)
    app.router.add_post(r"/historique/originaux/{action:depot|retirer}", servir_originaux)
    app.router.add_get("/fichiers-cloud", fichiers_cloud, allow_head=False)
    app.router.add_get("/fichiers-imprimante", fichiers_imprimante, allow_head=False)
    app.router.add_post("/fichiers-imprimante", fichiers_imprimante)
    app.router.add_get("/fichiers-imprimante/apercu", apercu_imprimante, allow_head=False)
    app.router.add_post("/fichiers-imprimante/apercu", apercu_imprimante)
    app.router.add_post("/fichiers-imprimante/supprimer/preparer", preparer_suppression_imprimante)
    app.router.add_post("/fichiers-imprimante/supprimer/confirmer", confirmer_suppression_imprimante)
    app.router.add_get("/fichiers-cloud/apercu", apercu_fichier, allow_head=False)
    app.router.add_get("/fichiers-cloud/telechargement", telechargement_fichier, allow_head=False)
    app.router.add_post("/fichiers-cloud/envoi", envoi_fichier)
    app.router.add_post("/compte", compte)
    app.router.add_post("/reconnexion", reconnexion)
    app.router.add_post("/imprimante", imprimante)
    app.router.add_post("/imprimante/renommer/preparer", preparer_renommage)
    app.router.add_post("/imprimante/renommer", confirmer_renommage)
    app.cleanup_ctx.append(conserver_temperatures)
    return app
