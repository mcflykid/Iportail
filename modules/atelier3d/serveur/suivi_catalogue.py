# SPDX-License-Identifier: GPL-3.0-or-later
import asyncio
import hashlib
import secrets
import time
from collections import Counter
from contextlib import suppress
from datetime import datetime, timezone
from atelier import selection as preference_selection
from anycubic_cloud_api.const.api_endpoints import API_ENDPOINT
from anycubic_cloud_api.exceptions.exceptions import AnycubicAuthError
from constats_diagnostic import constats
from entretien import cumuls_entretien
from fichiers_imprimante import CatalogueImprimante
from impressions import compteurs
from parc import ParcMachines
from pilotage import identifiant
from commandes_appareil import Axes, ConsultationIA, modele_qualifie, qualifies
from mise_a_jour import SuiviVersions
from timelapses import CatalogueVideos
from releves import MODELES_KOBRA, Releves, date, chiffre, objet


class SuiviCatalogue:
    @staticmethod
    def compte_thermique(client):
        try:
            return getattr(getattr(client, "anycubic_auth", None), "api_user_id", None)
        except AnycubicAuthError:
            return None

    def cle_thermique(self):
        compte = self.compte_thermique(self.client)
        if identifiant(compte) and self.cible and identifiant(self.cible[0]):
            return hashlib.sha256(f"{compte}:{self.cible[0]}".encode()).hexdigest()
        return None

    def contexte_filaments(self, imprimante):
        compte = self.compte_thermique(self.client)
        entree = self.imprimantes.get(imprimante) if isinstance(imprimante, str) else None
        machine = chiffre(entree.get("id")) if isinstance(entree, dict) else None
        if (imprimante != self.selection or not identifiant(compte) or compte != self.compte_catalogue or
                not identifiant(machine) or not self.cible or self.cible[0] != machine or
                self.etat not in ("disponible", "detail_indisponible")):
            raise ValueError("Cible de bobines obsolète")
        return compte, machine

    async def archiver_temperatures(self):
        if self.archives_thermiques is None:
            return
        async with self.verrou_thermique:
            instant = date()
            cle = self.cle_thermique()
            points = self.releves.thermique.points(instant) if cle else []
            with suppress(OSError, ValueError):
                await asyncio.to_thread(self.archives_thermiques.ajouter,
                                        cle, datetime.fromisoformat(instant).date(), points)

    def changer_releves(self):
        self.cache_historique_dates.clear()
        self.axes = Axes()
        self.ia = ConsultationIA()
        self.videos = CatalogueVideos()
        self.axes_qualifies = False
        self.ia_qualifiee = False
        self.versions = SuiviVersions()
        self.releves = Releves()
        self.cumuls_entretien = cumuls_entretien({})
        self.dernier_mqtt = self.dernier_mqtt_le = self.impression_depuis = self.ecart_horloge_mqtt = None
        self.travail_mqtt = None
        self.etat_pilotage = None
        self.reinitialiser_stockage_imprimante()

    def reinitialiser_stockage_imprimante(self):
        self.rapports_fichiers.couper()
        self.catalogue_imprimante = CatalogueImprimante(secrets.token_bytes(32))
        self.tickets_stockage.clear()

    async def lecture_cloud(self):
        for _ in range(2):
            jeton = await self.token()
            if not jeton:
                if self.camera:
                    await self.camera.fermer_courante()
                self.parc = ParcMachines()
                self.etat = "compte_absent"
                await self.arreter_mqtt()
                return
            client = await self.client_cloud(jeton)
            revision = client.revision
            catalogue = await client.lire(API_ENDPOINT.printer_get_printers)
            if self.jeton == jeton:
                break
        else:
            raise ValueError("Identité du catalogue instable")
        if not isinstance(catalogue, list):
            raise ValueError("Catalogue invalide")
        compte = self.compte_thermique(client)
        if self.compte_catalogue != compte:
            self.compte_catalogue = compte
            self.selection = None
            self.sel_catalogue = secrets.token_bytes(32)
        kobras = [r for r in catalogue if isinstance(r, dict) and
                  str(r.get("model", "")).strip().casefold().removeprefix("anycubic ") in MODELES_KOBRA]
        identifiants = Counter(chiffre(entree.get("id")) for entree in kobras)
        self.imprimantes = {
            hashlib.blake2s(str(numero).encode(), key=self.sel_catalogue, digest_size=16).hexdigest(): entree
            for entree in sorted(kobras, key=lambda r: chiffre(r.get("id")) or 0)
            if identifiant(numero := chiffre(entree.get("id"))) and identifiants[numero] == 1
        }
        self.derniere_actualisation = date()
        self.parc.noter(self.imprimantes, self.derniere_actualisation, time.monotonic())
        self.catalogue_parc_dispo = True
        restauree = None
        if self.dossier_selection is not None and identifiant(compte):
            ambigues = [numero for numero, nombre in identifiants.items() if nombre > 1 and identifiant(numero)]
            with suppress(OSError, ValueError):
                restauree = preference_selection.restaurer(self.dossier_selection, compte, self.imprimantes, ambigues)
        if restauree is not None:
            self.selection = restauree
        elif self.selection not in self.imprimantes:
            self.selection = next(iter(self.imprimantes)) if len(self.imprimantes) == 1 else None
        if self.selection is None:
            if self.camera:
                await self.camera.fermer_courante()
            self.etat = ("kobra_ambigue" if self.imprimantes else
                         "catalogue_indisponible" if kobras else "kobra_introuvable")
            await self.archiver_temperatures()
            self.cible = None
            self.changer_releves()
            self.pages_impressions.clear()
            self.fiches_impressions.clear()
            await self.arreter_mqtt()
            return
        entree = self.imprimantes[self.selection]
        cible = (chiffre(entree["id"]), entree.get("key"))
        if cible != self.cible:
            if self.camera:
                await self.camera.fermer_courante()
            await self.arreter_mqtt()
            await self.archiver_temperatures()
            self.cible = cible
            self.changer_releves()
            self.pages_impressions.clear()
            self.fiches_impressions.clear()
        # Le catalogue reste disponible même lorsque le détail échoue.
        self.axes_qualifies = False
        self.ia_qualifiee = False
        self.releves.cloud(entree, {})
        self.cumuls_entretien = cumuls_entretien(compteurs(entree))
        self.etat = "detail_indisponible"
        try:
            details = await client.lire(API_ENDPOINT.printer_info, query={"id": str(cible[0])})
            self.capture.enregistrer(cible[0], "cloud", "printer_info", details)
            if isinstance(details, dict) and chiffre(details.get("id")) == cible[0]:
                self.axes_qualifies = qualifies(entree, details)
                self.ia_qualifiee = modele_qualifie(entree, details)
                self.versions.actualiser(details, time.monotonic())
                self.releves.cloud(entree, details)
                base = objet(details.get("base"))
                statistiques = compteurs(base)
                self.cumuls_entretien.update({cle: valeur for cle, valeur in cumuls_entretien(statistiques).items()
                                              if valeur is not None})
                if operation := self.operation_filament():
                    operation.constater_cloud(entree, details, time.monotonic())
                self.releves.noter(self.releves.machine, "cloud_http", date(), **statistiques)
                self.etat = "disponible"
        finally:
            if self.etat in ("disponible", "detail_indisponible") and (
                self.mqtt is None or client.revision != revision
            ):
                await self.connecter_mqtt(entree)

    def diagnostic(self):
        """Constats et capture de la forme des rapports, sans valeur de mesure ni identifiant."""
        age = None
        # Une date absente ou mal formée donne un état dégradé (âge inconnu), jamais une erreur 500.
        with suppress(TypeError, ValueError, OverflowError):
            depuis = datetime.fromisoformat(self.derniere_actualisation)
            if depuis.tzinfo is None:
                depuis = depuis.replace(tzinfo=timezone.utc)
            age = max(0, round((datetime.now(timezone.utc) - depuis).total_seconds()))
        flux = self.etat_flux_mqtt(time.monotonic())
        return {"constats": constats(etat=self.etat, age_cloud_s=age, flux_mqtt=flux,
                                     ecart_horloge_s=self.ecart_horloge_mqtt),
                "age_cloud_s": age, "flux_mqtt": flux, "ecart_horloge_s": self.ecart_horloge_mqtt,
                "capture": self.capture.exporter(self.cible[0]) if self.cible else None}

    async def reinitialiser_session(self):
        self.generation_session += 1
        if self.camera:
            await self.camera.fermer_courante()
        await self.arreter_mqtt()
        await self.archiver_temperatures()
        self.client = self.jeton = self.cible = self.selection = None
        self.compte_catalogue = None
        self.envois_cloud.clear()
        self.bibliotheque_cloud = None
        self.gestion_fichiers.tickets.clear()
        self.derniers_lancements.clear()
        self.derniers_reglages_ace.clear()
        self.operations_filament.clear()
        self.derniere_modification_cloud = self.derniere_suppression_imprimante = float("-inf")
        self.cle_reglage_ace = secrets.token_bytes(32)
        self.cle_consigne = secrets.token_bytes(32)
        self.dernieres_consignes.clear()
        self.cle_apercu = secrets.token_bytes(32)
        self.cache_apercu = None
        self.cle_filament = secrets.token_bytes(32)
        self.imprimantes = {}
        self.parc = ParcMachines()
        self.catalogue_parc_dispo = False
        self.changer_releves()
        self.pages_impressions.clear()
        self.fiches_impressions.clear()
        self.prochaine = self.prochaine_mqtt = 0
        self.derniere_lecture = self.derniere_actualisation = None
        self.notifications.vider()
        self.notifications_centre.vider()

    async def selectionner(self, ref):
        async with self.lock:
            if (not isinstance(ref, str) or ref not in self.imprimantes or
                self.etat not in ("disponible", "detail_indisponible", "kobra_ambigue")):
                return False
            if self.dossier_selection is not None:
                if not identifiant(self.compte_catalogue):
                    raise OSError("Compte de la préférence non identifié")
                preference_selection.enregistrer(
                    self.dossier_selection, self.compte_catalogue, chiffre(self.imprimantes[ref]["id"]))
            if ref != self.selection:
                if self.camera:
                    await self.camera.fermer_courante()
                await self.arreter_mqtt()
                await self.archiver_temperatures()
                self.cible = None
                self.selection = ref
                self.changer_releves()
                self.pages_impressions.clear()
                self.fiches_impressions.clear()
                self.prochaine = self.prochaine_mqtt = 0
                self.derniere_actualisation = None
            return True
