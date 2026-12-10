# SPDX-License-Identifier: GPL-3.0-or-later
import asyncio
import hashlib
import secrets
import time
from urllib.parse import quote, unquote
from uuid import uuid4
import aiohttp
from aiohttp import web
from paho.mqtt import client as mqtt
from atelier.dossiers import donnees
from anycubic.http_transport import AnycubicRateLimited
from anycubic_cloud_api.const.api_endpoints import API_ENDPOINT
from apercu_impression import telecharger_apercu, url_apercu
from consultation_fichiers import LIMITE_OCTETS, origine_stockage, ouvrir_telechargement, url_telechargement
from envoi_fichier_cloud import MAX_OCTETS, deposer, envoyer_octets, fichier_prive, nom_gcode, recevoir
from fichiers_cloud import BibliothequeCloud, entier
from fichiers_imprimante import CatalogueImprimante, decoder_apercu, ordre_fichier
from pilotage import (
    identifiant, lire_stockage, modifier_stockage, transmettre_renommage,
    transmettre_stockage_imprimante,
)
from prevol_machine import verifier_machine_au_repos
from releves import chiffre, objet
from renommage import nom_imprimante


class SuiviFichiers:
    async def lire_fichiers(self, reference, page):
        async with self.lock:
            if not self.client or self.etat in ("compte_absent", "session_refusee", "profil_invalide"):
                self.bibliotheque_cloud = None
                return {"etat": "catalogue_indisponible"}
            cle = self.client, self.client.revision
            if self.bibliotheque_cloud is None or self.bibliotheque_cloud[0] != cle:
                self.bibliotheque_cloud = (cle, BibliothequeCloud(secrets.token_bytes(32)))

            async def appeler(endpoint, **donnees):
                await self.client._cloud_request_budget.acquire()
                reponse = objet(await lire_stockage(self.entetes_pilotage(), endpoint, **donnees))
                if chiffre(reponse.get("code")) != 1 or "data" not in reponse:
                    raise ValueError("Stockage Cloud indisponible")
                return reponse["data"]

            try:
                async with asyncio.timeout(25):
                    return await self.bibliotheque_cloud[1].lire(reference, page, appeler)
            except Exception:
                return {"etat": "catalogue_indisponible"}

    def contexte_fichiers(self):
        if (self.client is None or self.bibliotheque_cloud is None
                or self.etat in ("compte_absent", "session_refusee", "profil_invalide")):
            return None
        identite, _ = self.bibliotheque_cloud
        return self.bibliotheque_cloud if identite == (self.client, self.client.revision) else None

    async def gerer_file_attente(self, imprimante, action=None, reference=None):
        async with self.lock:
            cle = self.cle_thermique() if self.contexte_historique() else None
            if not self.file_attente or not cle or imprimante != self.selection:
                raise ValueError("Imprimante indisponible")
            if action == "ajouter":
                contexte = self.contexte_fichiers()
                if contexte is None:
                    raise ValueError("Catalogue ancien")
                bibliotheque = contexte[1]
                fichier = bibliotheque.catalogue.fichier_interne(reference)
                page = bibliotheque.derniere_page
                if not fichier or not page or fichier[2] != page[0]:
                    raise ValueError("Fichier indisponible")
                file = await asyncio.to_thread(self.file_attente.modifier, cle, action, fichier=fichier, page=page[1])
            elif action:
                file = await asyncio.to_thread(self.file_attente.modifier, cle, action, reference)
            else:
                file = await asyncio.to_thread(self.file_attente.lire, cle)
            return {"imprimante": imprimante, "entrees": [
                {"reference": entree["reference"], "nom": entree["fichier"][3],
                 **({"a_verifier": True} if entree.get("a_verifier") else {})} for entree in file["entrees"]]}

    def contexte_stockage_imprimante(self):
        imprimante = self.cible_en_ligne()
        if imprimante is not None and self.mqtt_etat == "mqtt_connecte" and self.mqtt:
            return self.client, self.client.revision, self.mqtt, imprimante, self.catalogue_imprimante
        return None

    async def demander_stockage_imprimante(self, contexte, action, source, dossier, nom=None):
        client, _, mqtt, imprimante, _ = contexte
        code, rapport, donnees = ordre_fichier(action, source, dossier, nom)

        async def envoyer():
            budget = client._cloud_request_budget
            await budget.acquire()
            if (contexte != self.contexte_stockage_imprimante()
                    or (action == "supprimer" and not self.lancement_disponible())):
                raise ValueError("Imprimante modifiée")
            try:
                resultat = objet(await transmettre_stockage_imprimante(self.entetes_pilotage(), {
                    "order_id": code, "printer_id": imprimante, "project_id": 0, "data": donnees,
                }))
            except AnycubicRateLimited as erreur:
                budget.defer(erreur.retry_after)
                raise
            if chiffre(resultat.get("code")) != 1:
                raise ValueError("Consultation refusée")
            return objet(resultat.get("data")).get("msgid")

        resultat = await self.rapports_fichiers.demander(mqtt, rapport, envoyer)
        if contexte != self.contexte_stockage_imprimante():
            raise ValueError("Imprimante modifiée")
        return resultat

    async def relever_dossier_imprimante(self, contexte, source, dossier):
        rapport = await self.demander_stockage_imprimante(contexte, "lire", source, dossier)
        if rapport.get("state") != "done":
            raise ValueError("Dossier indisponible")
        donnees = objet(rapport.get("data"))
        annonce = donnees.get("path")
        if annonce is not None and (not isinstance(annonce, str) or annonce.strip("/") != "/".join(dossier)):
            raise ValueError("Réponse liée à un autre dossier")
        return donnees.get("records")

    async def lire_stockage_imprimante(self, source, reference):
        try:
            async with asyncio.timeout(25), self.lock:
                contexte = self.contexte_stockage_imprimante()
                if contexte is None:
                    return {"etat": "imprimante_indisponible"}
                catalogue = contexte[-1]
                dossier = catalogue.dossier(source, reference)
                if dossier is None:
                    return {"etat": "dossier_indisponible"}
                lignes = await self.relever_dossier_imprimante(contexte, source, dossier)
                entrees = catalogue.projeter(source, dossier, lignes)
                navigation = [{"reference": catalogue.reference(source, dossier[:n]), "nom": nom}
                              for n, nom in enumerate(dossier, 1)]
                return {"etat": "disponible", "navigation": navigation, "entrees": entrees}
        except (ValueError, AnycubicRateLimited, aiohttp.ClientError, OSError, TimeoutError):
            return {"etat": "dossier_indisponible"}

    async def lire_apercu_imprimante(self, source, reference):
        try:
            async with asyncio.timeout(25), self.lock:
                contexte = self.contexte_stockage_imprimante()
                fichier = contexte[-1].fichier(source, reference) if contexte else None
                if fichier:
                    return decoder_apercu(await self.demander_stockage_imprimante(
                        contexte, "apercu", source, fichier.dossier, fichier.nom))
        except (ValueError, AnycubicRateLimited, aiohttp.ClientError, OSError, TimeoutError):
            pass
        return None

    async def preparer_suppression_imprimante(self, session, source, reference):
        if self.lock.locked():
            return {}
        async with self.lock:
            contexte = self.contexte_stockage_imprimante()
            fichier = contexte[-1].fichier(source, reference) if contexte else None
            if not fichier or fichier.octets is None or not self.lancement_disponible():
                return {}
            maintenant = time.monotonic()
            self.tickets_stockage = {cle: ticket for cle, ticket in self.tickets_stockage.items()
                                    if ticket[0] != session and ticket[1] > maintenant}
            if len(self.tickets_stockage) >= 64:
                return {}
            jeton = secrets.token_hex(16)
            self.tickets_stockage[jeton] = session, maintenant + 60, contexte, source, reference, fichier
            return {"jeton": jeton, "fichier": fichier.nom}

    def nom_affiche(self, ref, rang):
        """Nom choisi dans le compte s’il est sûr à afficher, sinon le libellé générique numéroté."""
        nom = nom_imprimante(objet(self.imprimantes.get(ref)).get("name"))
        return nom or "Kobra S1" + (f" · {rang}" if len(self.imprimantes) > 1 else "")

    async def relire_nom_imprimante(self, imprimante):
        """Nom actuel dans le catalogue Cloud (None s’il n’est pas affichable) ; erreur si la machine manque."""
        machines = await self.lire_cloud_bornee(lire_stockage, API_ENDPOINT.printer_get_printers)
        cibles = [m for m in machines if chiffre(objet(m).get("id")) == imprimante] if isinstance(machines, list) else []
        if len(cibles) != 1:
            raise ValueError("Imprimante introuvable")
        return nom_imprimante(cibles[0].get("name"))

    async def preparer_renommage(self, session, nom):
        nouveau = nom_imprimante(nom)
        if nouveau is None or self.lock.locked():
            return {}
        async with self.lock:
            selection, cible = self.selection, self.cible
            if selection is None or cible is None or selection not in self.imprimantes or not identifiant(cible[0]):
                return {}
            try:
                ancien = await self.relire_nom_imprimante(cible[0])
            except (ValueError, AnycubicRateLimited, aiohttp.ClientError, OSError, TimeoutError):
                return {}
            if ancien == nouveau or (selection, cible) != (self.selection, self.cible):
                return {}
            maintenant = time.monotonic()
            self.tickets_renommage = {cle: ticket for cle, ticket in self.tickets_renommage.items()
                                      if ticket[0] != session and ticket[1] > maintenant}
            if len(self.tickets_renommage) >= 16:
                return {}
            jeton = secrets.token_hex(16)
            self.tickets_renommage[jeton] = session, maintenant + 60, selection, cible[0], ancien, nouveau
            return {"jeton": jeton, "ancien": ancien or "Kobra S1", "nom": nouveau}

    async def renommer_imprimante(self, session, jeton, journal):
        if self.lock.locked():
            return "occupee"
        async with self.lock:
            ticket = self.tickets_renommage.get(jeton)
            if not ticket or ticket[0] != session:
                return "rejetee"
            _, expiration, selection, imprimante, ancien, nouveau = self.tickets_renommage.pop(jeton)
            if (expiration <= time.monotonic() or selection != self.selection
                    or self.cible is None or self.cible[0] != imprimante):
                return "rejetee"
            if time.monotonic() - self.dernier_renommage < 10:
                return "occupee"
            try:
                # Conflit : le nom a changé dans le compte depuis la préparation.
                if await self.relire_nom_imprimante(imprimante) != ancien:
                    return "rejetee"
            except (ValueError, AnycubicRateLimited, aiohttp.ClientError, OSError, TimeoutError):
                return "rejetee"
            if expiration <= time.monotonic() or selection != self.selection:
                return "rejetee"
            # Le journal ne garde ni l’ancien ni le nouveau nom.
            evenement = {"id": str(uuid4()), "action": "renommer-imprimante",
                         "date": int(time.time() * 1000), "resultat": "en_cours"}
            try:
                await asyncio.to_thread(journal.noter, evenement)
            except (ValueError, OSError):
                return "journal_indisponible"
            self.dernier_renommage = time.monotonic()
            try:
                await self.client._cloud_request_budget.acquire()
                resultat = await transmettre_renommage(self.entetes_pilotage(), imprimante, nouveau)
            except AnycubicRateLimited as erreur:
                self.client._cloud_request_budget.defer(erreur.retry_after)
                resultat = "rejetee"
            except (ValueError, OSError):
                resultat = "incertaine"
            if resultat == "acceptee":
                # Accusé Cloud : seule la relecture du catalogue confirme le nouveau nom.
                try:
                    if await self.relire_nom_imprimante(imprimante) != nouveau:
                        resultat = "incertaine"
                except (ValueError, AnycubicRateLimited, aiohttp.ClientError, OSError, TimeoutError):
                    resultat = "incertaine"
                self.prochaine = 0
            try:
                await asyncio.to_thread(journal.noter, {**evenement, "resultat": resultat})
            except (ValueError, OSError):
                return "incertaine"
            return resultat

    async def supprimer_fichier_imprimante(self, session, jeton, journal):
        if self.lock.locked():
            return "occupee"
        async with self.lock:
            ticket = self.tickets_stockage.get(jeton)
            if not ticket or ticket[0] != session:
                return "rejetee"
            _, expiration, contexte, source, reference, fichier = self.tickets_stockage.pop(jeton)
            if (expiration <= time.monotonic()
                    or contexte != self.contexte_stockage_imprimante() or not self.lancement_disponible()):
                return "rejetee"
            if time.monotonic() - self.derniere_suppression_imprimante < 3:
                return "occupee"
            try:
                async with asyncio.timeout(min(26, expiration - time.monotonic())):
                    lignes = await self.relever_dossier_imprimante(contexte, source, fichier.dossier)
                    catalogue = CatalogueImprimante(contexte[-1].cle)
                    catalogue.projeter(source, fichier.dossier, lignes)
                    if catalogue.fichier(source, reference) != fichier:
                        return "rejetee"
                    verifier_machine_au_repos(*await self.lire_machine_pour_prevol(contexte[-2]))
            except (ValueError, AnycubicRateLimited, aiohttp.ClientError, OSError, TimeoutError):
                return "rejetee"
            if (expiration <= time.monotonic() or contexte != self.contexte_stockage_imprimante()
                    or not self.lancement_disponible()):
                return "rejetee"
            evenement = {"id": str(uuid4()), "action": "supprimer-fichier-imprimante",
                         "date": int(time.time() * 1000), "resultat": "en_cours"}
            try:
                await asyncio.to_thread(journal.noter, evenement)
            except (ValueError, OSError):
                return "journal_indisponible"
            resultat = "rejetee"
            if (expiration > time.monotonic() and contexte == self.contexte_stockage_imprimante()
                    and self.lancement_disponible()):
                resultat = "incertaine"
                self.derniere_suppression_imprimante = time.monotonic()
                try:
                    async with asyncio.timeout(expiration - time.monotonic()):
                        rapport = await self.demander_stockage_imprimante(
                            contexte, "supprimer", source, fichier.dossier, fichier.nom)
                    if rapport.get("state") == "success" and rapport.get("code") in (None, 0, 200):
                        resultat = "acceptee"
                except (ValueError, AnycubicRateLimited, aiohttp.ClientError, OSError, TimeoutError):
                    pass
                contexte[-1].fichiers.pop(source, None)
            try:
                await asyncio.to_thread(journal.noter, {**evenement, "resultat": resultat})
            except (ValueError, OSError):
                return "incertaine"
            return resultat

    async def preparer_modification_cloud(self, session, choix):
        async with self.lock:
            return self.gestion_fichiers.preparer(session, self.contexte_fichiers(), choix)

    async def confirmer_modification_cloud(self, session, jeton, journal):
        if self.modification_cloud_en_cours or self.envoi_cloud_en_cours:
            return "occupee"
        self.modification_cloud_en_cours = True
        limite = time.monotonic() + 48
        try:
            async with self.lock:
                contexte = self.contexte_fichiers()
                try:
                    operation = self.gestion_fichiers.confirmer(session, contexte, jeton)
                    if time.monotonic() - self.derniere_modification_cloud < 3:
                        return "occupee"

                    async def lire(endpoint, **kwargs):
                        return await self.lire_cloud_bornee(lire_stockage, endpoint, **kwargs)

                    async with asyncio.timeout(min(25, limite - time.monotonic())):
                        if not await operation.verifier(lire):
                            return "rejetee"
                except Exception:
                    return "rejetee"

                resultats = []
                for cible in operation.cibles:
                    resultat = await self.modifier_fichier_cloud(operation, cible, journal, limite)
                    resultats.append(resultat)
                    if resultat != "acceptee":
                        break
                if len(operation.cibles) == 1:
                    return resultats[0]
                return resultats + ["non_envoyee"] * (len(operation.cibles) - len(resultats))
        finally:
            self.modification_cloud_en_cours = False

    async def modifier_fichier_cloud(self, operation, cible, journal, limite):
        contexte = operation.compte
        expire = min(limite, operation.expire)
        if contexte is not self.contexte_fichiers() or expire <= time.monotonic():
            return "rejetee"
        budget = self.client._cloud_request_budget
        try:
            async with asyncio.timeout(expire - time.monotonic()):
                await budget.acquire()
        except AnycubicRateLimited:
            return "occupee"
        except TimeoutError:
            return "rejetee"
        if contexte is not self.contexte_fichiers() or expire <= time.monotonic():
            return "rejetee"

        evenement = {"id": str(uuid4()), "action": operation.action + "-fichier",
                     "date": int(time.time() * 1000), "resultat": "en_cours"}
        try:
            await asyncio.to_thread(journal.noter, evenement)
        except (ValueError, OSError):
            return "journal_indisponible"
        resultat = "rejetee"
        if contexte is self.contexte_fichiers() and expire > time.monotonic():
            self.derniere_modification_cloud = time.monotonic()
            resultat = "incertaine"
            try:
                async with asyncio.timeout(expire - time.monotonic()):
                    reponse = await modifier_stockage(self.entetes_pilotage(), operation.endpoint, cible.corps)
                donnees = objet(reponse).get("data")
                accuse = donnees == "" if operation.action == "supprimer" else donnees in (None, "", {}, [])
                if chiffre(objet(reponse).get("code")) == 1 and accuse:
                    resultat = "acceptee"
            except AnycubicRateLimited as erreur:
                budget.defer(erreur.retry_after)
            except (aiohttp.ClientError, OSError, ValueError, TimeoutError):
                pass
            bibliotheque = contexte[1]
            bibliotheque.espace = bibliotheque.derniere_page = None
            bibliotheque.catalogue.refs_fichiers.clear()
            bibliotheque.catalogue.extensions.clear()
            bibliotheque.catalogue.medias.clear()
        try:
            await asyncio.to_thread(journal.noter, {**evenement, "resultat": resultat})
        except (ValueError, OSError):
            return "incertaine" if resultat != "rejetee" else resultat
        return resultat

    async def lire_apercu_fichier(self, reference):
        if self.apercu_en_cours:
            return None
        self.apercu_en_cours = True
        try:
            async with asyncio.timeout(22):
                async with self.lock:
                    contexte = self.contexte_fichiers()
                    if not contexte:
                        return None
                    catalogue = contexte[1].catalogue
                    fichier = catalogue.fichier_interne(reference)
                    media = catalogue.media_interne(reference)
                    if not fichier or not media:
                        return None
                    image, _ = media
                    if not image and fichier[1]:
                        detail = objet(await self.lire_cloud_bornee(lire_stockage, API_ENDPOINT.project_gcode_info_fdm,
                                                                    query={"id": str(fichier[1])}))
                        if (entier(detail.get("file_id"), 2**53 - 1) == fichier[0]
                                and entier(detail.get("gcode_id"), 2**53 - 1) == fichier[1]):
                            image = url_apercu(detail)
                if origine_stockage(image) and contexte is self.contexte_fichiers():
                    contenu = await telecharger_apercu(image)
                    if (contexte is self.contexte_fichiers()
                            and catalogue.fichier_interne(reference) == fichier
                            and catalogue.media_interne(reference) == media):
                        return contenu
        except (aiohttp.ClientError, TimeoutError, ValueError, AnycubicRateLimited):
            return None
        finally:
            self.apercu_en_cours = False
        return None

    async def telecharger_fichier(self, reference, req):
        if self.telechargement_en_cours:
            raise web.HTTPConflict()
        self.telechargement_en_cours = True
        response = None
        try:
            async with asyncio.timeout(22):
                async with self.lock:
                    contexte = self.contexte_fichiers()
                    if not contexte:
                        raise web.HTTPNotFound()
                    catalogue = contexte[1].catalogue
                    fichier = catalogue.fichier_interne(reference)
                    media = catalogue.media_interne(reference)
                    if not fichier or not media:
                        raise web.HTTPNotFound()
                    _, annonce = media
                    if annonce is not None and not 0 < annonce <= LIMITE_OCTETS:
                        raise web.HTTPNotFound()

                    async def lire(endpoint, **donnees):
                        return await self.lire_cloud_bornee(lire_stockage, endpoint, **donnees)

                    url = await url_telechargement(lire, fichier[0])
            if not url or contexte is not self.contexte_fichiers():
                raise web.HTTPNotFound()
            async with ouvrir_telechargement(url, annonce) as (blocs, taille):
                if contexte is not self.contexte_fichiers():
                    raise web.HTTPNotFound()
                nom = quote(fichier[3], safe="", errors="replace")
                response = web.StreamResponse(headers={
                    "Content-Type": "application/octet-stream", "Content-Length": str(taille),
                    "Content-Disposition": f"attachment; filename=\"fichier-cloud\"; filename*=UTF-8''{nom}",
                })
                await response.prepare(req)
                recus = 0
                async for bloc in blocs:
                    recus += len(bloc)
                    if recus > taille or contexte is not self.contexte_fichiers():
                        raise ConnectionResetError("Transfert interrompu")
                    await response.write(bloc)
                if recus != taille:
                    raise ConnectionResetError("Transfert incomplet")
                await response.write_eof()
                return response
        except (aiohttp.ClientError, TimeoutError, ValueError, OSError, AnycubicRateLimited):
            if response is not None and response.prepared:
                if req.transport:
                    req.transport.close()
                return response
            raise web.HTTPNotFound() from None
        finally:
            self.telechargement_en_cours = False

    async def envoi_fichier_cloud(self, req, dossier):
        try:
            nom = nom_gcode(unquote(req.headers.get("X-Atelier-Fichier", ""), errors="strict"))
        except ValueError:
            nom = None
        annonce = req.content_length
        if (req.query or not nom or type(annonce) is not int or not 0 < annonce <= MAX_OCTETS
                or req.content_type != "application/octet-stream" or req.headers.get("Content-Encoding")):
            raise web.HTTPBadRequest()
        if self.envoi_cloud_en_cours or self.modification_cloud_en_cours:
            raise web.HTTPConflict()
        self.envoi_cloud_en_cours = True
        try:
            async with self.lock:
                client = self.client
                if client is None or self.etat in ("compte_absent", "session_refusee", "profil_invalide"):
                    raise web.HTTPConflict()
                revision = client.revision
                en_tetes = self.entetes_pilotage()

            def session_admise():
                return client is self.client and client.revision == revision

            async def appeler(endpoint, corps):
                nettoyage = endpoint == API_ENDPOINT.unlock_storage_space
                if not nettoyage and not session_admise():
                    raise ValueError("Compte modifié")
                await client._cloud_request_budget.acquire()
                if not nettoyage and not session_admise():
                    raise ValueError("Compte modifié")
                try:
                    if endpoint == API_ENDPOINT.user_store:
                        reponse = await lire_stockage(en_tetes, endpoint, corps=corps)
                    else:
                        reponse = await modifier_stockage(en_tetes, endpoint, corps)
                except AnycubicRateLimited as erreur:
                    client._cloud_request_budget.defer(erreur.retry_after)
                    raise
                if chiffre(objet(reponse).get("code")) != 1:
                    raise ValueError("Échange Cloud refusé")
                return reponse.get("data")

            async def transferer(url, fichier, taille):
                if not session_admise():
                    raise ValueError("Compte modifié")
                await envoyer_octets(url, fichier, taille)

            with fichier_prive(dossier) as fichier:
                async with asyncio.timeout(65):
                    empreinte = await recevoir(req.content.iter_chunked(64 * 1024), fichier, annonce)
                identite = (client, revision, hashlib.sha256(nom.encode() + b"\0" + empreinte).digest())
                maintenant = time.monotonic()
                self.envois_cloud = {cle: info for cle, info in self.envois_cloud.items() if info[0] > maintenant}
                if not session_admise():
                    raise web.HTTPConflict()
                if identite in self.envois_cloud:
                    return self.envois_cloud[identite][1]
                if len(self.envois_cloud) >= 32:
                    raise web.HTTPTooManyRequests()
                self.envois_cloud[identite] = (maintenant + 300, {"etat": "incertain", "reservation_liberee": None})
                resultat = await deposer(nom, annonce, fichier, appeler, transferer)
                identifiant_cloud = resultat.pop("id_interne", None)
                contexte = self.contexte_fichiers()
                if contexte and session_admise() and resultat["etat"] == "indexe":
                    bibliotheque = contexte[1]
                    bibliotheque.espace = None
                    if identifiant_cloud:
                        resultat["reference"] = bibliotheque.catalogue.reference("fichier", identifiant_cloud)
                if session_admise():
                    self.envois_cloud[identite] = (time.monotonic() + 300, resultat)
                return resultat
        except (ValueError, aiohttp.ClientPayloadError, TimeoutError):
            raise web.HTTPBadRequest() from None
        except OSError:
            raise web.HTTPServiceUnavailable() from None
        finally:
            self.envoi_cloud_en_cours = False
