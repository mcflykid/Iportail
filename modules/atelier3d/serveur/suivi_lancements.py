# SPDX-License-Identifier: GPL-3.0-or-later
import asyncio
import hashlib
import json
import logging
import time
from atelier.dossiers import donnees
from anycubic.http_transport import AnycubicRateLimited
from anycubic_cloud_api.const.api_endpoints import API_ENDPOINT
from fichiers_cloud import CatalogueCloud, parametres_page
from fichiers_imprimante import CatalogueImprimante, format_lancement_stockage, segment_admis
from impressions import detail_correspond, historique, identifiant_tache
from lancement_cloud import prevol, prevol_stockage
from manque_filament import manques_filament
from pilotage import (
    FICHIERS_DOSSIER_CLOUD, identifiant, lire_details, lire_fiche_cloud, lire_stockage,
    transmettre_lancement, transmettre_lancement_stockage,
)
from releves import chiffre, objet


LANCEMENTS_STOCKAGE = {"lancer-interne": "interne", "lancer-usb": "usb"}
LANCEMENT_FILE_ATTENTE = "lancer-file-attente"
LANCEMENTS_SOURCES = (*LANCEMENTS_STOCKAGE, "reimprimer", LANCEMENT_FILE_ATTENTE)


class SuiviLancements:
    def lancement_disponible(self):
        travail = self.travail_mqtt
        occupe = travail and travail[0] == "busy" and time.monotonic() - travail[1] < 90
        return (not occupe and self.etat == "disponible" and self.client and self.cible and self.selection
                and identifiant(self.cible[0]) and not self.filament_en_cours() and self.releves.tache is None
                and self.releves.machine.get("statut", {}).get("valeur") == "au_repos")

    async def lire_cloud_bornee(self, requete, *args, **kwargs):
        budget = self.client._cloud_request_budget
        await budget.acquire()
        try:
            reponse = objet(await requete(self.entetes_pilotage(), *args, **kwargs))
        except AnycubicRateLimited as erreur:
            budget.defer(erreur.retry_after)
            raise
        if chiffre(reponse.get("code")) != 1 or "data" not in reponse:
            raise ValueError("Lecture Cloud refusée")
        return reponse["data"]

    async def lire_machine_pour_prevol(self, imprimante):
        machines = await self.lire_cloud_bornee(lire_stockage, API_ENDPOINT.printer_get_printers)
        if not isinstance(machines, list):
            raise ValueError("Catalogue d’imprimantes invalide")
        cibles = [m for m in machines if chiffre(objet(m).get("id")) == imprimante]
        if len(cibles) != 1:
            raise ValueError("Imprimante introuvable")
        return cibles[0], objet(await self.lire_cloud_bornee(lire_details, imprimante))

    async def prevol_cloud(self, reference):
        if not self.lancement_disponible() or not self.bibliotheque_cloud:
            raise ValueError("Imprimante indisponible")
        identite, bibliotheque = self.bibliotheque_cloud
        if identite != (self.client, self.client.revision):
            raise ValueError("Catalogue ancien")
        fichier = bibliotheque.catalogue.fichier_interne(reference)
        if not fichier or not fichier[1]:
            raise ValueError("Fichier indisponible")
        plan, projet = await self.prevol_fichier_cloud(fichier)
        contenu = json.dumps([self.selection, fichier, projet, plan], sort_keys=True, ensure_ascii=True)
        preuve = hashlib.blake2s(contenu.encode(), key=bibliotheque.catalogue.cle, digest_size=16).hexdigest()
        return fichier[0], plan, preuve

    async def prevol_fichier_cloud(self, fichier):
        imprimante = self.cible[0]
        async with asyncio.timeout(34):
            gcode = await self.lire_cloud_bornee(lire_stockage, API_ENDPOINT.project_gcode_info_fdm,
                                                 query={"id": str(fichier[1])})
            cible, detail = await self.lire_machine_pour_prevol(imprimante)
        if not self.lancement_disponible():
            raise ValueError("État modifié")
        plan = prevol(cible, detail, fichier, objet(gcode))
        return plan, objet(detail.get("project")).get("id")

    async def prevol_file_attente(self, reference):
        cle = self.cle_thermique()
        if not self.file_attente or not cle:
            raise ValueError("File d’attente indisponible")
        file = await asyncio.to_thread(self.file_attente.lire, cle)
        entree = next(iter(file["entrees"]), None)
        if not entree or entree["reference"] != reference or entree.get("a_verifier"):
            raise ValueError("Prochaine impression modifiée")
        fichier = tuple(entree["fichier"])
        dossier = fichier[2]
        catalogue = CatalogueCloud(self.sel_catalogue)
        ref_catalogue = catalogue.reference("fichier", fichier[0])
        page = entree["page"]
        for numero in (page, page + 1, page - 1):
            if 1 <= numero <= 1000:
                lignes = await self.lire_cloud_bornee(lire_stockage, FICHIERS_DOSSIER_CLOUD,
                                                       corps=parametres_page(dossier, numero))
                catalogue.fichiers(lignes, dossier)
                if catalogue.fichier_interne(ref_catalogue) == fichier:
                    break
        else:
            raise ValueError("Fichier Cloud modifié ou indisponible")
        plan, projet = await self.prevol_fichier_cloud(fichier)
        identite = [id(self.client), cle, file["revision"], fichier, projet]
        preuve = self.preuve_lancement_source(LANCEMENT_FILE_ATTENTE, reference, identite, plan, self.sel_catalogue)
        return fichier[0], {**plan, "revision_file": file["revision"]}, preuve

    async def preparer_lancement_cloud(self, reference):
        async with self.lock:
            try:
                _, plan, preuve = await self.prevol_cloud(reference)
                return {"imprimante": self.selection, "preuve": preuve,
                        "fichier": plan["fichier"], "bobines": plan["bobines"],
                        "alertes": manques_filament(self.releves.ace, plan["correspondances"])}
            except Exception:
                return {}

    def preuve_lancement_source(self, action, reference, identite, plan, cle):
        contenu = json.dumps([action, reference, self.selection, self.client.revision, identite, plan],
                             sort_keys=True, ensure_ascii=True)
        return hashlib.blake2s(contenu.encode(), key=cle, digest_size=16).hexdigest()

    async def prevol_lancement_stocke(self, action, reference):
        source = LANCEMENTS_STOCKAGE[action]
        contexte = self.contexte_stockage_imprimante()
        catalogue = contexte[-1] if contexte else None
        fichier = catalogue.fichier(source, reference) if catalogue else None
        if not fichier or not format_lancement_stockage(source, fichier.nom) or not fichier.octets:
            raise ValueError("Fichier indisponible")
        donnees = await self.relever_dossier_imprimante(contexte, source, fichier.dossier)
        relu = CatalogueImprimante(catalogue.cle)
        relu.projeter(source, fichier.dossier, donnees)
        if relu.fichier(source, reference) != fichier:
            raise ValueError("Fichier modifié")
        rapport = await self.demander_stockage_imprimante(contexte, "apercu", source, fichier.dossier, fichier.nom)
        cible, detail = await self.lire_machine_pour_prevol(contexte[-2])
        if contexte != self.contexte_stockage_imprimante():
            raise ValueError("Imprimante modifiée")
        plan = prevol_stockage(cible, detail, source, fichier, rapport)
        identite = [fichier.dossier, fichier.nom, fichier.octets, fichier.ajoute, objet(detail.get("project")).get("id")]
        return fichier, plan, self.preuve_lancement_source(action, reference, identite, plan, catalogue.cle)

    async def prevol_reimpression(self, reference):
        fiche = self.fiche_historique_admise(reference)
        if not fiche or not fiche["gcode"] or chiffre(fiche["ligne"].get("print_status")) not in (2, 3):
            raise ValueError("G-code historique indisponible")
        tache, gcode_id = fiche["tache"], fiche["gcode"]
        imprimante = self.cible[0]
        historique = objet(await self.lire_cloud_bornee(lire_fiche_cloud, tache))
        if (not any(identifiant_tache(historique.get(cle)) for cle in ("id", "task_id", "taskid"))
                or not detail_correspond(historique, imprimante, tache, fiche["projet"])
                or ("gcode_id" in historique and identifiant_tache(historique["gcode_id"]) != gcode_id)
                or ("print_status" in historique and chiffre(historique["print_status"]) not in (2, 3))):
            raise ValueError("Tâche modifiée")
        gcode = objet(await self.lire_cloud_bornee(lire_stockage, API_ENDPOINT.project_gcode_info_fdm,
                                                  query={"id": str(gcode_id)}))
        nom = gcode.get("name")
        fichier = identifiant_tache(gcode.get("file_id"))
        if not fichier or not segment_admis(nom):
            raise ValueError("G-code indisponible")
        cible, detail = await self.lire_machine_pour_prevol(imprimante)
        if self.fiche_historique_admise(reference) is not fiche:
            raise ValueError("Tâche modifiée")
        plan = prevol(cible, detail, (fichier, gcode_id, 0, nom), gcode)
        identite = [id(self.client), tache, fiche["projet"], fichier, gcode_id, objet(detail.get("project")).get("id")]
        return fichier, plan, self.preuve_lancement_source("reimprimer", reference, identite, plan, self.cle_apercu)

    async def prevol_lancement_source(self, action, reference):
        if not self.lancement_disponible():
            raise ValueError("Imprimante indisponible")
        async with asyncio.timeout(38):
            if action == LANCEMENT_FILE_ATTENTE:
                res = await self.prevol_file_attente(reference)
            else:
                res = (await self.prevol_reimpression(reference) if action == "reimprimer"
                       else await self.prevol_lancement_stocke(action, reference))
        if not self.lancement_disponible():
            raise ValueError("État modifié")
        return res

    async def preparer_lancement_source(self, action, reference):
        async with self.lock:
            try:
                _, plan, preuve = await self.prevol_lancement_source(action, reference)
                return {"imprimante": self.selection, "preuve": preuve,
                        "fichier": plan["fichier"], "bobines": plan["bobines"],
                        "alertes": manques_filament(self.releves.ace, plan["correspondances"])}
            except Exception:
                return {}

    async def terminer_envoi_file(self, cle, reference, resultat):
        if resultat in ("acceptee", "rejetee"):
            try:
                action = "retirer" if resultat == "acceptee" else "liberer"
                await asyncio.to_thread(self.file_attente.modifier, cle, action, reference)
            except (OSError, ValueError):
                logging.warning("Impossible de finaliser l’entrée de la file d’attente.")
                if resultat == "acceptee":
                    return "acceptee_retrait_incomplet"
        return resultat

    async def lancer_cloud(self, ordre):
        async with self.lock:
            expire = ordre.get("expireA")
            action = ordre.get("action")
            if (set(ordre) != {"action", "imprimante", "reference", "preuve", "expireA"}
                    or action not in ("lancer", *LANCEMENTS_SOURCES) or ordre["imprimante"] != self.selection
                    or type(expire) is not int or not 0 < expire - time.time() * 1000 <= 60_000
                    or not self.lancement_disponible()):
                return "rejetee"
            imprimante = self.cible[0]
            source = LANCEMENTS_STOCKAGE.get(action)
            cle_file = self.cle_thermique() if action == LANCEMENT_FILE_ATTENTE else None
            contexte = self.contexte_stockage_imprimante() if source else self.contexte_historique()
            maintenant = time.monotonic()
            self.derniers_lancements = {cible: instant for cible, instant in self.derniers_lancements.items()
                                         if maintenant - instant < 120}
            if imprimante in self.derniers_lancements or len(self.derniers_lancements) >= 64:
                return "rejetee"
            try:
                fichier, plan, preuve = (await self.prevol_cloud(ordre["reference"]) if action == "lancer"
                                         else await self.prevol_lancement_source(action, ordre["reference"]))
                if preuve != ordre["preuve"]:
                    return "rejetee"
                verifie = time.monotonic()
                await self.client._cloud_request_budget.acquire()
            except Exception:
                return "rejetee"
            def prevol_valide():
                actuel = self.contexte_stockage_imprimante() if source else self.contexte_historique()
                return (self.lancement_disponible() and time.monotonic() - verifie <= 5
                        and time.time() * 1000 < expire and actuel == contexte)

            if not prevol_valide():
                return "rejetee"
            if cle_file:
                try:
                    # Même après une coupure, l’entrée reste bloquée dès la première tentative.
                    await asyncio.to_thread(self.file_attente.modifier, cle_file, "reserver", ordre["reference"],
                                            revision=plan["revision_file"])
                except (OSError, ValueError):
                    return "rejetee"
                if not prevol_valide():
                    return await self.terminer_envoi_file(cle_file, ordre["reference"], "rejetee")
            self.derniers_lancements[imprimante] = time.monotonic()
            try:
                if source:
                    return await transmettre_lancement_stockage(self.entetes_pilotage(), imprimante, source, fichier,
                                                                plan["correspondances"])
                resultat = await transmettre_lancement(self.entetes_pilotage(), imprimante, fichier, plan["correspondances"])
                if cle_file:
                    return await self.terminer_envoi_file(cle_file, ordre["reference"], resultat)
                return resultat
            except AnycubicRateLimited as erreur:
                self.client._cloud_request_budget.defer(erreur.retry_after)
                return "incertaine"
