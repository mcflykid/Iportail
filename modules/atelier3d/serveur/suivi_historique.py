# SPDX-License-Identifier: GPL-3.0-or-later
import asyncio
import hashlib
import json
import time
from contextlib import suppress
from datetime import datetime, timezone
import aiohttp
from anycubic.http_transport import AnycubicHTTPUnauthorized, AnycubicRateLimited
from anycubic_cloud_api.const.api_endpoints import API_ENDPOINT
from anycubic_cloud_api.exceptions.exceptions import AnycubicAuthError
from apercu_impression import telecharger_apercu, url_apercu
from fichiers_imprimante import decoder_apercu
from impressions import (
    CHAMPS_FICHE, TAILLE_PAGE, detail_correspond, detail_historique, historique, identifiant_tache,
)
from messages_compte import texte as texte_cloud
from parc import ParcMachines
from pilotage import identifiant, lire_details, lire_fiche_cloud, lire_stockage, transmettre_message
from releves import chiffre, objet
from tendances import lire_jours


ATTENTE_RELEVE_NOTIFICATIONS = 3
PAGES_HISTORIQUE_DATE_MAX = 20
ERREURS_CLOUD_APERCU = (AnycubicAuthError, AnycubicHTTPUnauthorized, AnycubicRateLimited,
                       aiohttp.ClientError, OSError, TimeoutError, ValueError)


class SuiviHistorique:
    def reference_apercu(self):
        releves = self.releves
        if self.etat != "disponible" or not self.client or not self.selection or not releves.tache:
            return None
        imprimante = self.cible[0] if self.cible else None
        champs = json.dumps([self.generation_session, self.selection, imprimante, self.client.revision, releves.tache,
                            releves.tache_apercu, releves.gcode_apercu, releves.apercu_impression, releves.source_apercu,
                            releves.chemin_apercu]).encode()
        return hashlib.blake2s(champs, key=self.cle_apercu, digest_size=16).hexdigest()

    def url_pour_apercu(self, reference):
        if not reference:
            return None
        fiche = self.fiche_historique_admise(reference)
        return fiche["image"] if fiche else None

    async def chercher_apercu_cloud(self, imprimante, projet, tache, gcode, url, contexte_valide):
        url_detail = None
        if tache:
            try:
                async with asyncio.timeout(12):
                    detail = objet(await self.lire_cloud_bornee(lire_fiche_cloud, tache, contexte_valide=contexte_valide))
            except ERREURS_CLOUD_APERCU:
                detail = {}
            if not contexte_valide():
                return None
            if (any(identifiant_tache(detail.get(cle)) for cle in ("id", "task_id", "taskid"))
                    and detail_correspond(detail, imprimante, tache, projet)):
                url_detail = url_apercu(detail)
                if url_detail and url_detail != url and (image := await telecharger_apercu(url_detail)):
                    return image
                gcode = gcode or identifiant_tache(detail.get("gcode_id"))
        if gcode and contexte_valide():
            async with asyncio.timeout(12):
                fichier = objet(await self.lire_cloud_bornee(lire_stockage, API_ENDPOINT.project_gcode_info_fdm,
                                                             query={"id": str(gcode)}, contexte_valide=contexte_valide))
            if contexte_valide() and identifiant_tache(fichier.get("gcode_id")) == gcode:
                if (url_fichier := url_apercu(fichier)) and url_fichier not in (url, url_detail):
                    return await telecharger_apercu(url_fichier)
        return None

    async def lire_apercu_actif(self, reference, interroger_machine):
        url = self.releves.apercu_impression
        if url and (image := await telecharger_apercu(url)):
            return "png", image
        async with asyncio.timeout(25):
            async with self.lock:
                if reference != self.reference_apercu() or not self.cible:
                    return None
                client, imprimante, projet = self.client, self.cible[0], self.releves.tache
                tache = identifiant_tache(self.releves.tache_apercu or projet)
                gcode = self.releves.gcode_apercu
                source, chemin = self.releves.source_apercu, self.releves.chemin_apercu

            def contexte_valide():
                return client is self.client and reference == self.reference_apercu()

            try:
                image = await self.chercher_apercu_cloud(imprimante, projet, tache, gcode, url, contexte_valide)
                if image:
                    return "png", image
            except ERREURS_CLOUD_APERCU:
                pass
            if interroger_machine and source and chemin and contexte_valide() and (contexte := self.contexte_stockage_imprimante()):
                rapport = await self.demander_stockage_imprimante(contexte, "apercu", source, chemin[:-1], chemin[-1])
                return decoder_apercu(rapport)
        return None

    async def lire_apercu(self, reference, *, interroger_machine=True):
        actif = bool(reference) and reference == self.reference_apercu()
        url = None if actif else self.url_pour_apercu(reference)
        if not actif and not url:
            return None
        cle = reference, url
        stockage_disponible = bool(interroger_machine and actif and self.releves.source_apercu and self.releves.chemin_apercu
                                   and self.contexte_stockage_imprimante())
        cache = self.cache_apercu
        if cache and cache[0] == cle and cache[1] > time.monotonic():
            _, _, image, stockage_deja_disponible = cache
            if image is not None or stockage_deja_disponible or not stockage_disponible:
                return image
        if self.apercu_en_cours:
            return None
        self.apercu_en_cours = True
        generation, client = self.generation_session, self.client
        try:
            if actif:
                image = await self.lire_apercu_actif(reference, interroger_machine)
            else:
                contenu = await telecharger_apercu(url)
                image = ("png", contenu) if contenu else None
            valide = reference == self.reference_apercu() if actif else url == self.url_pour_apercu(reference)
            if generation != self.generation_session or client is not self.client or not valide:
                return None
            self.cache_apercu = (cle, time.monotonic() + 120, image, stockage_disponible)
            return image
        except (AnycubicRateLimited, aiohttp.ClientError, OSError, TimeoutError, ValueError):
            return None
        finally:
            self.apercu_en_cours = False

    def contexte_historique(self):
        if (self.client and self.cible and self.selection
                and self.etat in ("disponible", "detail_indisponible")):
            return self.client, self.client.revision, self.selection, self.cible[0]
        return None

    def memoriser_fiche_historique(self, tache, ligne):
        contexte = self.contexte_historique()
        _, revision, selection, imprimante = contexte
        cle = json.dumps(["fiche", revision, selection, imprimante, tache]).encode()
        reference = hashlib.blake2s(cle, key=self.cle_apercu, digest_size=16).hexdigest()
        if reference in self.fiches_impressions:
            self.fiches_impressions.pop(reference)
        elif len(self.fiches_impressions) >= 500:
            self.fiches_impressions.pop(next(iter(self.fiches_impressions)))
        self.fiches_impressions[reference] = {
            "contexte": contexte, "expire": time.monotonic() + 300, "tache": tache,
            "projet": identifiant_tache(ligne.get("id")), "image": url_apercu(ligne),
            "gcode": identifiant_tache(ligne.get("gcode_id")),
            "ligne": {cle: ligne.get(cle) for cle in CHAMPS_FICHE},
            "cache": None,
        }
        return reference

    def fiche_historique_admise(self, reference):
        fiche = self.fiches_impressions.get(reference)
        contexte = self.contexte_historique()
        if (fiche and contexte and fiche["expire"] > time.monotonic()
                and fiche["contexte"][0] is contexte[0] and fiche["contexte"][1:] == contexte[1:]):
            return fiche
        return None

    def cle_entretien(self, imprimante):
        if self.contexte_historique() and imprimante == self.selection:
            return self.cle_thermique()
        return None

    def autoriser_original(self, reference):
        fiche = self.fiche_historique_admise(reference)
        if not fiche or chiffre(fiche["ligne"]["print_status"]) not in (2, 3):
            return None
        cible = self.cle_thermique()
        if not cible:
            return None
        contexte = fiche["contexte"]
        cle = hashlib.sha256(f"{cible}:{fiche['tache']}".encode()).hexdigest()

        def admis():
            return (self.client is contexte[0] and self.client.revision == contexte[1]
                    and self.selection == contexte[2] and self.cle_thermique() == cible)

        return cle, admis

    async def refuser_session_historique(self):
        self.pages_impressions.clear()
        self.cache_historique_dates.clear()
        self.fiches_impressions.clear()
        self.etat = "session_refusee"
        self.parc = ParcMachines()
        await self.arreter_mqtt()
        await self.archiver_temperatures()
        self.client = None
        self.prochaine = time.monotonic() + 300
        return {"etat": "session_refusee"}

    async def lire_historique(self, ref, page, debut=None, fin=None):
        if debut is not None or fin is not None:
            return await self.lire_historique_dates(ref, page, debut, fin)
        async with self.lock:
            contexte = self.contexte_historique()
            if not contexte or ref != self.selection:
                return {"etat": "selection_indisponible"}
            cle = (contexte[1:], page)
            cache = self.pages_impressions.get(cle)
            if cache and cache[0] > time.monotonic() and cache[2] is self.client:
                return cache[1]
            try:
                async with asyncio.timeout(12):
                    lignes = await self.client.lire(API_ENDPOINT.print_history, query={
                        "printer_id": self.cible[0], "page": page, "limit": TAILLE_PAGE,
                    })
                resultat = {"etat": "disponible", **historique(lignes, self.cible[0], self.memoriser_fiche_historique)}
            except (AnycubicAuthError, AnycubicHTTPUnauthorized):
                return await self.refuser_session_historique()
            except AnycubicRateLimited:
                return {"etat": "echange_limite"}
            except Exception:
                return {"etat": "historique_indisponible"}
            if len(self.pages_impressions) >= 20:
                self.pages_impressions.pop(next(iter(self.pages_impressions)))
            self.pages_impressions[self.contexte_historique()[1:], page] = (time.monotonic() + 60, resultat, self.client)
            return resultat

    async def lire_historique_dates(self, ref, page, debut, fin):
        contexte = self.contexte_historique()
        if not contexte or ref != self.selection or not debut or not fin or debut > fin:
            return {"etat": "selection_indisponible"}
        cle = (*contexte, debut, fin)
        cache = self.cache_historique_dates.get(cle)
        if cache and cache[0] > time.monotonic():
            impressions, suite = cache[1], cache[2]
        else:
            impressions = []
            suite = False
            try:
                async with asyncio.timeout(45):
                    for numero in range(1, PAGES_HISTORIQUE_DATE_MAX + 1):
                        resultat = await self.lire_historique(ref, numero)
                        if self.contexte_historique() != contexte:
                            return {"etat": "selection_indisponible"}
                        if resultat.get("etat") != "disponible":
                            return resultat
                        impressions.extend(impression for impression in resultat["impressions"]
                                           if isinstance(impression.get("depart"), str)
                                           and debut <= impression["depart"][:10] <= fin)
                        if not resultat["suite"]:
                            break
                    else:
                        suite = True
            except TimeoutError:
                return {"etat": "historique_indisponible"}
            if len(self.cache_historique_dates) >= 4:
                self.cache_historique_dates.pop(next(iter(self.cache_historique_dates)))
            self.cache_historique_dates[cle] = (time.monotonic() + 60, impressions, suite)
        commencement = (page - 1) * TAILLE_PAGE
        return {"etat": "disponible", "impressions": impressions[commencement:commencement + TAILLE_PAGE],
                "suite": commencement + TAILLE_PAGE < len(impressions),
                "couverture_partielle": suite}

    def contexte_notifications_centre(self):
        return (self.client, self.generation_session) if self.client is not None else None

    def contexte_notifications(self):
        compte = self.contexte_notifications_centre()
        return (*compte, self.selection) if compte is not None and self.selection else None

    async def transport_notifications(self, chemin, corps):
        client = self.client
        if client is None:
            raise ValueError("Compte indisponible")
        budget = client._cloud_request_budget
        await budget.acquire()
        try:
            return objet(await transmettre_message({**client._web_headers(),
                                                    **client.anycubic_auth.get_auth_headers(with_token=True)},
                                                   chemin, corps))
        except AnycubicRateLimited as erreur:
            budget.defer(erreur.retry_after)
            raise

    async def lire_notifications(self, ref, page):
        if self.selection is None or ref != self.selection:
            return {"etat": "selection_indisponible"}
        noms = {}
        for imprimante in self.imprimantes.values():
            numero = chiffre(objet(imprimante).get("id"))
            if numero:
                noms[numero] = texte_cloud(objet(imprimante).get("name"), 100)
        return await self.notifications.lire(page, noms)

    async def lire_notifications_centre(self):
        contexte = self.contexte_notifications_centre()
        if contexte is None or self.notifications.verrou.locked():
            return []
        compte = self.compte_thermique(contexte[0])
        if not identifiant(compte):
            return []
        page = await self.notifications_centre.lire(1)
        if contexte != self.contexte_notifications_centre() or page.get("etat") != "disponible":
            return []
        evenements = []
        for entree in page["notifications"]:
            reference = self.notifications_centre.cles.resoudre([entree["cle"]])
            if reference is None:
                continue
            source, (numero,) = reference
            cle = hashlib.sha256(f"{compte}:{source}:{numero}".encode()).hexdigest()
            evenements.append({"cle": cle, "date": entree["date"], "resultat": entree["resultat"]})
        return evenements

    async def mutation_notifications(self, muter, *args):
        contexte = self.contexte_notifications()
        if contexte is None:
            return "rejetee"
        # Une écriture arrivée pendant le relevé peut patienter, sans reprendre un ancien contexte.
        try:
            async with asyncio.timeout(ATTENTE_RELEVE_NOTIFICATIONS), self.notifications_centre.verrou:
                if contexte != self.contexte_notifications():
                    return "rejetee"
        except TimeoutError:
            return "occupee"
        return await muter(*args)

    async def lire_tendances(self, ref, jours):
        contexte = self.contexte_historique()
        if not contexte or ref != self.selection:
            return {"etat": "selection_indisponible"}
        if self.lecture_tendances:
            return {"etat": "lecture_en_cours"}
        self.lecture_tendances = True
        try:
            maintenant = datetime.now(timezone.utc).date()

            async def lire_page(page):
                if self.contexte_historique() != contexte:
                    return {"etat": "selection_indisponible"}
                return await self.lire_historique(ref, page)

            lignes, complet = await lire_jours(lire_page, maintenant, jours)
            if self.contexte_historique() != contexte:
                return {"etat": "selection_indisponible"}
            archive = None
            if (cle := self.cle_thermique()) and self.archives_thermiques is not None:
                with suppress(OSError, ValueError):
                    await self.archiver_temperatures()
                    archive = await asyncio.to_thread(self.archives_thermiques.lire, cle, maintenant)
            if self.contexte_historique() != contexte:
                return {"etat": "selection_indisponible"}
            return {"etat": "disponible", "historique_complet": complet,
                    "archive_disponible": archive is not None,
                    "jours": [{**ligne, "temperatures": (archive or {}).get(ligne["jour"])} for ligne in lignes]}
        finally:
            self.lecture_tendances = False

    async def lire_detail_historique(self, reference):
        async with self.lock:
            fiche = self.fiche_historique_admise(reference)
            if not fiche:
                return {"etat": "fiche_indisponible"}
            cache = fiche["cache"]
            if cache and cache[0] > time.monotonic():
                return cache[1]
            tache = fiche["tache"]
            try:
                async with asyncio.timeout(12):
                    detail = await self.lire_cloud_bornee(lire_fiche_cloud, tache)
            except (AnycubicAuthError, AnycubicHTTPUnauthorized):
                return await self.refuser_session_historique()
            except Exception:
                detail = None
            if self.fiche_historique_admise(reference) is not fiche:
                return {"etat": "fiche_indisponible"}
            complet = detail_correspond(detail, self.cible[0], tache, fiche["projet"])
            if complet:
                fiche["image"] = url_apercu(detail) or fiche["image"]
            contenu = detail_historique(fiche["ligne"], detail if complet else {})
            note = None
            cle_note = self.cle_note_historique(fiche)
            if cle_note and self.notes_historique is not None:
                with suppress(OSError, ValueError):
                    valeur_note = await asyncio.to_thread(self.notes_historique.lire, cle_note)
                    note = valeur_note["note"] if valeur_note else None
            resultat = {"etat": "disponible", "fiche": {
                **contenu, "apercu": fiche["image"] is not None, "complet": complet,
                "note": note,
                **({"reimprimable": True} if fiche.get("gcode") and contenu["etat"] in ("terminee", "arretee") else {}),
            }}
            fiche["cache"] = (time.monotonic() + (60 if complet else 10), resultat)
            return resultat

    def cle_note_historique(self, fiche):
        cible = self.cle_thermique()
        if not cible or not fiche or type(fiche.get("tache")) not in (str, int):
            return None
        return hashlib.sha256(f"{cible}:{fiche['tache']}".encode()).hexdigest()

    async def noter_historique(self, reference, note):
        async with self.lock:
            fiche = self.fiche_historique_admise(reference)
            cle = self.cle_note_historique(fiche)
            if not fiche or not cle or self.notes_historique is None:
                return {"etat": "fiche_indisponible"}
            try:
                resultat = await asyncio.to_thread(self.notes_historique.noter, cle, note)
            except (OSError, ValueError):
                return {"etat": "note_indisponible"}
            fiche["cache"] = None
            return {"etat": "disponible", "note": resultat["note"]}

    async def lire_micrologiciel(self):
        """Notes de version de la machine suivie, en lecture seule : un seul détail Cloud, jamais d'ordre."""
        if not (self.client and self.cible and self.selection in self.imprimantes) or self.etat != "disponible":
            return {"etat": "imprimante_indisponible"}
        cible, client = self.cible, self.client

        async def firmware():
            async with asyncio.timeout(12):
                return objet(await self.lire_cloud_bornee(lire_details, cible[0])).get("fw_version")

        try:
            return await self.notes_micrologiciel.lire(
                (id(client), cible[0]), self.imprimantes[self.selection].get("model"), firmware)
        except (AnycubicAuthError, AnycubicRateLimited, aiohttp.ClientError, OSError, TimeoutError, ValueError):
            return {"etat": "cloud_indisponible"}
