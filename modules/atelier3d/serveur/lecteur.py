# SPDX-License-Identifier: GPL-3.0-or-later
"""Atelier Cloud isolé sur un socket local. Le MQTT reste réservé aux lectures."""
import asyncio
import base64
import hashlib
import json
import logging
import os
import re
import secrets
import ssl
import sys
import time
from collections import Counter
from contextlib import suppress
from datetime import datetime, timedelta, timezone
from functools import partial
from urllib.parse import quote, unquote
from uuid import uuid4

# Version minimale (#110) : les dépendances épinglées (multidict, pycparser) et asyncio.timeout exigent Python 3.11.
# Le contrôle précède leur import pour signaler la cause au portail plutôt qu’une erreur d’import obscure.
VERSION_PYTHON_MINIMALE = (3, 11)
if sys.version_info < VERSION_PYTHON_MINIMALE:
    print("atelier:python_trop_ancien", file=sys.stderr, flush=True)
    sys.exit(78)

import aiohttp
from aiohttp import web
from paho.mqtt import client as mqtt

from anycubic.vendor_config import load_vendor_config
from atelier.dossiers import donnees

# Le client historique initialise le profil de signature lors de son import.
try:
    PROFIL = "profil_disponible" if load_vendor_config() else "materiel_client_absent"
except (OSError, ValueError, TypeError, AttributeError):
    PROFIL = "profil_invalide"

from anycubic.account_auth import AccountAuth
from atelier import selection as preference_selection
from atelier.identifiants_coffre import IdentifiantsCoffre
from anycubic.http_transport import (
    AnycubicHTTPUnauthorized, AnycubicRateLimited, CloudHTTPTransport,
)
from anycubic.session_api import SessionRecovery
from anycubic_cloud_api.const.api_endpoints import API_ENDPOINT
from anycubic_cloud_api.const.mqtt import (
    MQTT_HOST, MQTT_PORT, MQTT_ROOT_TOPIC_PLUS, MQTT_ROOT_TOPIC_PRINTER,
)
from anycubic_cloud_api.exceptions.exceptions import AnycubicAuthError, AnycubicMQTTClientError
from anycubic_cloud_api.models.auth import AnycubicAuthMode
from apercu_impression import telecharger_apercu, url_apercu
from archives_thermiques import ArchivesThermiques
from bilan_mqtt import DELAI_BILAN_S, BilanMqtt, sonder, trier
from tls_mqtt import contexte_tls
from camera_agora import CameraAgora
from capture_rapports import CaptureRapports, etiquette
from constats_diagnostic import constats, ecart_horloge
from consignes import (ACTION_FAMILLE, CIBLES, analyser, entier as entier_consigne, famille, limites_eclairage,
                       limites_impression, limites_repos, limites_ventilation, limites_vitesse, mode_detail)
from consultation_fichiers import LIMITE_OCTETS, origine_stockage, ouvrir_telechargement, url_telechargement
from emplacement_ace import prevol_emplacement, profil_admis
from entretien import CarnetEntretien, CarnetModifie, cumuls_entretien, fibre_chargee
from etat_impression import PHASES_ACTIVES, TERMINAUX
from envoi_fichier_cloud import MAX_OCTETS, deposer, envoyer_octets, fichier_prive, nom_gcode, recevoir
from fiches_filament import FABRICANT, ID as ID_FICHE_FILAMENT, TAILLE_REQUETE, FichesFilament
from atelier.coffre_filaments import ouvrir_canal_filaments
from fichiers_cloud import BibliothequeCloud, CatalogueCloud, entier, parametres_page
from fichiers_imprimante import (SOURCES as SOURCES_IMPRIMANTE, TAILLE_RAPPORT_APERCU, CatalogueImprimante,
                                RapportsFichiers, decoder_apercu, format_lancement_stockage, ordre_fichier, segment_admis)
from file_attente import ACTIONS_FILE_ATTENTE, FileAttente
from filament_ace import ORDRES_FILAMENT, OperationFilament, emplacement_admis, prevol_filament
from gestion_fichiers_cloud import GestionFichiers
from impressions import (
    CHAMPS_FICHE, TAILLE_PAGE, compteurs, detail_correspond, detail_historique,
    historique, identifiant_tache,
)
from journal_commandes import JournalCommandes
from boite_notifications import BoiteNotifications
from messages_compte import texte as texte_cloud
from lancement_cloud import prevol, prevol_stockage
from manque_filament import manques_filament
from notes_micrologiciel import NotesMicrologiciel
from originaux import ArchiveOriginaux, ArchivePleine, nom_original
from parc import ParcMachines
from pilotage import (FICHIERS_DOSSIER_CLOUD, PHASES_PILOTABLES, identifiant, lire_details, lire_fiche_cloud, lire_stockage,
                      modifier_stockage, transmettre_camera, transmettre_commande, transmettre_consigne,
                      transmettre_emplacement, transmettre_filament, transmettre_lancement,
                      transmettre_lancement_stockage, transmettre_relais, transmettre_renommage, transmettre_sechage,
                      transmettre_message, transmettre_sonde, transmettre_stockage_imprimante)
from prevol_machine import verifier_machine_au_repos
from releves import MODELES_KOBRA, VENTILATEURS, Releves, date, chiffre, objet
from relais_ace import ETATS_AVANT_RELAIS, prevol_relais
from renommage import nom_imprimante
from sechage_ace import ETATS_AVANT_SECHAGE, prevol_sechage
from tendances import PERIODES, lire_jours

SILENCE_MQTT_S = 300
ATTENTE_RELEVE_NOTIFICATIONS = 3
LANCEMENTS_STOCKAGE = {"lancer-interne": "interne", "lancer-usb": "usb"}
LANCEMENT_FILE_ATTENTE = "lancer-file-attente"
LANCEMENTS_SOURCES = (*LANCEMENTS_STOCKAGE, "reimprimer", LANCEMENT_FILE_ATTENTE)


class Compte(AccountAuth):
    def slicer_token(self):
        return ""


class AccesRefuse(AnycubicAuthError):
    pass


class CatalogueRefuse51000(ValueError):
    pass


class Client(SessionRecovery, CloudHTTPTransport):
    """Réutilise la signature historique et restreint le client aux lectures et à l’échange de session."""
    async def _fetch_ext_resp(self, *args, **kwargs):
        await self._cloud_request_budget.acquire()
        try:
            return await super()._fetch_ext_resp(*args, **{**kwargs, "allow_redirects": False})
        except AnycubicRateLimited as erreur:
            self._cloud_request_budget.defer(erreur.retry_after)
            raise

    def session_renouvelee(self, _):
        self.revision += 1

    async def _fetch_api_resp(self, endpoint, *args, **kwargs):
        if endpoint not in (API_ENDPOINT.auth_sig_token, API_ENDPOINT.user_info,
                            API_ENDPOINT.printer_get_printers, API_ENDPOINT.printer_info,
                            API_ENDPOINT.print_history):
            raise ValueError("Opération hors du périmètre de lecture")
        return await super()._fetch_api_resp(endpoint, *args, **kwargs)

    async def lire(self, endpoint, **kwargs):
        reponse = objet(await self._fetch_api_resp(endpoint, **kwargs))
        code = chiffre(reponse.get("code"))
        if endpoint == API_ENDPOINT.printer_get_printers and code == 51000:
            raise CatalogueRefuse51000()
        if code != 1 or "data" not in reponse:
            raise ValueError("Réponse du catalogue refusée")
        return reponse["data"]


def journal_mqtt(code):
    # Le parent ne relaie que les codes exacts de son catalogue.
    if __name__ == "__main__":
        print(f"atelier:{code}", file=sys.stderr, flush=True)


class ClientMqtt(mqtt.Client):
    def reconnect(self):
        try:
            return super().reconnect()
        except ssl.SSLCertVerificationError as erreur:
            # Codes numériques OpenSSL, sans message ni nom d’hôte.
            cause = {
                9: "mqtt_tls_pas_encore_valide",
                10: "mqtt_tls_expire",
                18: "mqtt_tls_chaine", 19: "mqtt_tls_chaine",
                20: "mqtt_tls_chaine", 21: "mqtt_tls_chaine",
                62: "mqtt_tls_nom", 64: "mqtt_tls_nom",
            }.get(getattr(erreur, "verify_code", None), "mqtt_tls_refuse")
            journal_mqtt(cause)
            raise
        except ssl.SSLError:
            journal_mqtt("mqtt_tls_refuse")
            raise


class Suivi:
    def __init__(self, session, archives_thermiques=None, fiches_filament=None, file_attente=None, *,
                 coffre_compte=None, dossier_selection=None):
        self.session = session
        self.fiches_filament = fiches_filament
        self.archives_thermiques = archives_thermiques
        self.file_attente = file_attente
        self.verrou_thermique = asyncio.Lock()
        self.lecture_tendances = False
        self.compte = Compte(coffre=coffre_compte)
        self.lock = asyncio.Lock()
        self.generation_session = 0
        self.client = None
        self.jeton = None
        self.cible = None
        self.mqtt = None
        self.mqtt_etat = "non_tente"
        self.tls_mqtt = "non_verifies"
        self.flux_mqtt_muet = False
        self.abonnement_mqtt = None
        self.dernier_mqtt = None
        self.dernier_mqtt_le = None
        self.impression_depuis = None
        self.releves = Releves()
        self.cumuls_entretien = cumuls_entretien({})
        self.etat = "initialisation"
        self.prochaine = 0
        self.derniere_lecture = None
        self.derniere_actualisation = None
        self.imprimantes = {}
        self.parc = ParcMachines()
        self.catalogue_parc_dispo = False
        self.selection = None
        self.dossier_selection = dossier_selection
        self.compte_catalogue = None
        self.sel_catalogue = secrets.token_bytes(32)
        self.prochaine_mqtt = self.prochaine_sonde = 0
        self.bilan_mqtt = BilanMqtt(lambda code: journal_mqtt(code))
        self.pages_impressions = {}
        self.fiches_impressions = {}
        self.bibliotheque_cloud = None
        self.derniers_lancements = {}
        self.derniers_reglages_ace = {}
        self.cle_reglage_ace = secrets.token_bytes(32)
        self.dernieres_consignes = {}
        self.cle_consigne = secrets.token_bytes(32)
        self.etat_pilotage = None
        self.travail_mqtt = None
        self.operations_filament = {}
        self.cle_apercu = secrets.token_bytes(32)
        self.cache_apercu = None
        self.apercu_en_cours = False
        self.notes_micrologiciel = NotesMicrologiciel()
        self.telechargement_en_cours = False
        self.camera = None
        self.envoi_cloud_en_cours = False
        self.gestion_fichiers = GestionFichiers()
        # Boîte de notifications du compte (#227) : le contexte est relu après chaque attente.
        self.notifications = BoiteNotifications(self.transport_notifications, self.contexte_notifications)
        self.notifications_centre = BoiteNotifications(
            self.transport_notifications, self.contexte_notifications_centre, compteurs=False)
        self.modification_cloud_en_cours = False
        self.derniere_modification_cloud = float("-inf")
        self.envois_cloud = {}
        self.cle_filament = secrets.token_bytes(32)
        self.rapports_fichiers = RapportsFichiers()
        self.capture = CaptureRapports()
        self.ecart_horloge_mqtt = None
        self.catalogue_imprimante = CatalogueImprimante(secrets.token_bytes(32))
        self.tickets_stockage = {}
        self.derniere_suppression_imprimante = float("-inf")
        self.tickets_renommage = {}
        self.dernier_renommage = float("-inf")

    def recevoir_mqtt(self, rapport, instant):
        if self.cible:
            self.capture.enregistrer(self.cible[0], "mqtt", etiquette(rapport.get("type")) or "autre", rapport)
        if (ecart := ecart_horloge(rapport.get("timestamp"), time.time())) is not None:
            self.ecart_horloge_mqtt = ecart
        self.rapports_fichiers.recevoir(self.mqtt, rapport)
        if self.camera:
            self.camera.observer(rapport)
        avant = self.releves.numero_releve
        self.releves.mqtt(rapport)
        if (rapport.get("type") == "status" and rapport.get("action") == "workReport"
                and rapport.get("code") in (None, 0, 200) and rapport.get("state") in ("busy", "free")):
            self.travail_mqtt = (rapport["state"], instant)
        if operation := self.operation_filament():
            operation.observer(rapport, instant)
        if self.releves.numero_releve != avant:
            self.bilan_mqtt.releve()
            self.dernier_mqtt = instant
            self.dernier_mqtt_le = date()

    def etat_flux_mqtt(self, instant):
        self.bilan_mqtt.verifier(instant)
        etat = self._etat_flux_mqtt(instant)
        if etat == "muet" and not self.flux_mqtt_muet:
            journal_mqtt("mqtt_telemetrie_perdue")
        elif etat == "actif" and self.flux_mqtt_muet:
            journal_mqtt("mqtt_telemetrie_retablie")
        self.flux_mqtt_muet = etat == "muet"
        return etat

    def _etat_flux_mqtt(self, instant):
        statut = (self.releves.machine.get("statut", {}).get("valeur")
                  if self.etat in ("disponible", "detail_indisponible") else None)
        actif = statut in PHASES_ACTIVES
        if not actif:
            self.impression_depuis = None
        elif self.impression_depuis is None:
            self.impression_depuis = instant
        if self.mqtt_etat != "mqtt_connecte" or self.abonnement_mqtt is None:
            return "indisponible"
        if not actif:
            if statut in TERMINAUX:
                return "repos"
            return {"au_repos": "repos", "en_pause": "pause", "hors_ligne": "hors_ligne"}.get(statut, "inconnu")
        debut = max(self.impression_depuis, self.abonnement_mqtt)
        if self.dernier_mqtt is not None and self.dernier_mqtt >= debut:
            return "actif" if instant - self.dernier_mqtt < SILENCE_MQTT_S else "muet"
        return "attente" if instant - debut < SILENCE_MQTT_S else "muet"

    def etat_connexion(self, instant):
        compte = "non_verifie"
        if self.etat == "session_refusee":
            compte = "refuse"
        elif self.etat == "compte_absent":
            compte = "absent"
        elif self.client is not None:
            compte = "session_obtenue"
        elif not self.compte.identifiants_disponibles():
            compte = "absent"
        return {"certificats": self.tls_mqtt, "compte": compte, "flux": self.etat_flux_mqtt(instant),
                "dernier_rapport_mqtt": self.dernier_mqtt_le}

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

    async def arreter_mqtt(self, etat="non_tente"):
        client, self.mqtt = self.mqtt, None
        self.mqtt_etat = etat
        self.abonnement_mqtt = None
        self.bilan_mqtt.arrete()
        self.reinitialiser_stockage_imprimante()
        if client:
            client.disconnect()
            await asyncio.to_thread(client.loop_stop)

    async def connecter_mqtt(self, entree):
        if time.monotonic() < self.prochaine_mqtt:
            return
        await self.arreter_mqtt()
        type_machine, cle = chiffre(entree.get("machine_type")), entree.get("key")
        if type_machine is None or not isinstance(cle, str) or not re.fullmatch(r"[\w-]{1,128}", cle, re.ASCII):
            self.mqtt_etat = "mqtt_indisponible"
            return
        auth = self.client.anycubic_auth
        boucle = asyncio.get_running_loop()
        sujets = (f"{MQTT_ROOT_TOPIC_PRINTER}{type_machine}/{cle}/#",
                  f"{MQTT_ROOT_TOPIC_PLUS}{type_machine}/{cle}/#")

        def etat(client, valeur, refuses=0):
            if client is self.mqtt:
                self.mqtt_etat = valeur
                self.abonnement_mqtt = time.monotonic() if valeur == "mqtt_connecte" else None
                if valeur == "mqtt_connecte":
                    journal_mqtt("mqtt_connecte")
                    # Abonnement accepté : bilan de réception après le délai, et demande d’état qui doit répondre par MQTT.
                    self.bilan_mqtt.abonne(self.abonnement_mqtt, refuses)
                    boucle.call_later(DELAI_BILAN_S + 1, lambda: client is self.mqtt and self.etat_flux_mqtt(time.monotonic()))
                    self.lancer_sonde(client)
                else:
                    journal_mqtt("mqtt_connexion_indisponible")
                    self.bilan_mqtt.arrete()
                    self.reinitialiser_stockage_imprimante()

        def refuser(client):
            if client is self.mqtt:
                journal_mqtt("mqtt_broker_refuse")
                self.prochaine_mqtt = time.monotonic() + 300
                asyncio.create_task(self.arreter_mqtt("mqtt_refuse"))

        def arrivee(client, sort, rapport):
            if client is self.mqtt:
                self.bilan_mqtt.compter(sort)
                if rapport is not None:
                    self.recevoir_mqtt(rapport, time.monotonic())

        def connecte(client, _, flags, raison, properties):
            if raison.is_failure:
                boucle.call_soon_threadsafe(refuser, client)
                return
            client.subscribe([(sujet, 0) for sujet in sujets])

        def abonne(client, _, mid, raisons, properties):
            if all(r.is_failure for r in raisons):
                boucle.call_soon_threadsafe(refuser, client)
            else:
                boucle.call_soon_threadsafe(etat, client, "mqtt_connecte", sum(r.is_failure for r in raisons))

        def connexion_impossible(client, _):
            boucle.call_soon_threadsafe(etat, client, "mqtt_indisponible")

        def deconnecte(client, _, flags, raison, properties):
            boucle.call_soon_threadsafe(etat, client, "mqtt_indisponible")

        def message(client, _, rapport):
            attente = self.rapports_fichiers.attente
            apercu = attente is not None and attente.connexion is client and attente.action == "fileDetails"
            sort, contenu = trier(rapport.retain, rapport.payload, apercu, TAILLE_RAPPORT_APERCU, time.time())
            boucle.call_soon_threadsafe(arrivee, client, sort, contenu)

        try:
            tls = contexte_tls()
        except FileNotFoundError:
            journal_mqtt("mqtt_materiel_absent")
            self.tls_mqtt = "absents"
            self.mqtt_etat = "mqtt_certificats_absents"
            return
        except (OSError, ValueError):
            journal_mqtt("mqtt_materiel_invalide")
            self.tls_mqtt = "invalides"
            self.mqtt_etat = "mqtt_certificats_invalides"
            return
        journal_mqtt("mqtt_materiel_charge")
        self.tls_mqtt = "charges"
        try:
            client = ClientMqtt(mqtt.CallbackAPIVersion.VERSION2,
                                 client_id=auth.get_mqtt_client_id(), protocol=mqtt.MQTTv311)
            client.tls_set_context(tls)
            client.username_pw_set(*auth.get_mqtt_login_info())
            client.on_connect = connecte
            client.on_subscribe = abonne
            client.on_disconnect = deconnecte
            client.on_connect_fail = connexion_impossible
            client.on_message = message
            client.reconnect_delay_set(5, 60)
            client.connect_async(MQTT_HOST, MQTT_PORT, 90)
            if client.loop_start() != mqtt.MQTT_ERR_SUCCESS:
                raise OSError("Boucle MQTT indisponible")
            self.mqtt = client
            self.mqtt_etat = "mqtt_connexion"
        except (OSError, ValueError, AnycubicMQTTClientError):
            journal_mqtt("mqtt_connexion_indisponible")
            self.mqtt_etat = "mqtt_indisponible"

    def lancer_sonde(self, client):
        """Une demande d’état (lecture de l’éclairage) au plus toutes les dix minutes, imprimante en ligne."""
        imprimante, cloud = self.cible_en_ligne(), self.client
        if imprimante is None or time.monotonic() < self.prochaine_sonde:
            return
        self.prochaine_sonde = time.monotonic() + 600

        async def envoyer():
            await cloud._cloud_request_budget.acquire()
            if client is not self.mqtt or cloud is not self.client:
                return None
            return await transmettre_sonde(self.entetes_pilotage(), imprimante)

        asyncio.create_task(sonder(envoyer, journal_mqtt))

    async def token(self):
        try:
            return await self.compte.token(self.session)
        except RuntimeError:
            if self.compte.login_blocked:
                raise AccesRefuse("Compte refusé") from None
            raise

    async def renouveler(self):
        jeton = await self.compte.renew_after_rejection(self.session)
        if jeton != self.jeton:
            # Le nouveau jeton doit repasser par la vérification d’identité.
            self.jeton = None
        return jeton

    async def client_cloud(self, jeton):
        client = self.client
        if client is None or self.jeton != jeton:
            if self.camera:
                await self.camera.fermer_courante()
            client = Client(self.session, self.session.cookie_jar,
                            auth_mode=AnycubicAuthMode.SLICER, auth_token=jeton,
                            refresh_access=self.renouveler)
            client.revision = 0
            client._session_renewed = client.session_renouvelee
            await client._get_user_token_with_access_token()
            await client.get_user_info()
            await self.arreter_mqtt()
            if self.compte_thermique(self.client) != self.compte_thermique(client):
                self.parc = ParcMachines()
                await self.archiver_temperatures()
                self.changer_releves()
            self.client, self.jeton = client, jeton
        return client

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
        self.releves.cloud(entree, {})
        self.cumuls_entretien = cumuls_entretien(compteurs(entree))
        self.etat = "detail_indisponible"
        try:
            details = await client.lire(API_ENDPOINT.printer_info, query={"id": str(cible[0])})
            self.capture.enregistrer(cible[0], "cloud", "printer_info", details)
            if isinstance(details, dict) and chiffre(details.get("id")) == cible[0]:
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

    async def actualiser(self):
        async with self.lock:
            if time.monotonic() >= self.prochaine:
                self.etat = "catalogue_indisponible"
                self.catalogue_parc_dispo = False
                pause = 60
                try:
                    if PROFIL != "profil_disponible":
                        self.etat = PROFIL
                    else:
                        self.derniere_lecture = date()
                        async with asyncio.timeout(40):
                            await self.lecture_cloud()
                except CatalogueRefuse51000:
                    self.etat = "catalogue_refuse_51000"
                    await self.arreter_mqtt()
                except (AnycubicAuthError, AnycubicHTTPUnauthorized):
                    self.etat = "session_refusee"
                    self.parc = ParcMachines()
                    await self.arreter_mqtt()
                    await self.archiver_temperatures()
                    self.client = None
                    pause = 300
                except AnycubicRateLimited as erreur:
                    self.etat = "echange_limite"
                    pause = max(60, erreur.retry_after)
                except Exception:
                    # Aucun corps, compte, jeton ou détail brut du fournisseur dans la réponse.
                    if self.etat != "detail_indisponible":
                        await self.arreter_mqtt()
                finally:
                    self.prochaine = time.monotonic() + pause
            fiches = ()
            if self.fiches_filament is not None:
                with suppress(OSError, ValueError):
                    fiches = await asyncio.to_thread(self.fiches_filament.lire)
            operation = self.operation_filament()
            catalogue_actif = self.etat in ("disponible", "detail_indisponible", "kobra_ambigue")
            parc = self.parc.public(time.monotonic(), self.catalogue_parc_dispo)
            return {"etat": self.etat, "profil": PROFIL, "mqtt": self.mqtt_etat,
                    "connexion": self.etat_connexion(time.monotonic()),
                    "derniere_lecture": self.derniere_lecture,
                    "derniere_actualisation": self.derniere_actualisation,
                    "compte_associe": self.compte.identifiants_disponibles(),
                    "imprimantes": [{"id": ref, "nom": self.nom_affiche(ref, i)}
                                    for i, ref in enumerate(self.imprimantes, 1)] if catalogue_actif else [],
                    "imprimante": self.selection if catalogue_actif else None,
                    "camera_disponible": self.cible_en_ligne() is not None,
                    "parc": parc,
                    "relecture_s": max(0, round(self.prochaine - time.monotonic())),
                    "filament_ace": operation.public(time.monotonic()) if operation and catalogue_actif else None,
                    "apercu_impression": self.reference_apercu(),
                    **self.releves.public(fiches)}

    def reference_apercu(self):
        image = self.releves.apercu_impression
        if self.etat != "disponible" or not self.client or not self.selection or not self.releves.tache or not image:
            return None
        champs = json.dumps([self.selection, self.releves.tache, self.client.revision, image]).encode()
        return hashlib.blake2s(champs, key=self.cle_apercu, digest_size=16).hexdigest()

    def url_pour_apercu(self, reference):
        if not reference:
            return None
        if reference == self.reference_apercu():
            return self.releves.apercu_impression
        fiche = self.fiche_historique_admise(reference)
        return fiche["image"] if fiche else None

    async def lire_apercu(self, reference):
        url = self.url_pour_apercu(reference)
        if not url:
            return None
        cle = reference, url
        cache = self.cache_apercu
        if cache and cache[0] == cle and cache[1] > time.monotonic():
            return cache[2]
        if self.apercu_en_cours:
            return None
        self.apercu_en_cours = True
        generation, client = self.generation_session, self.client
        try:
            image = await telecharger_apercu(url)
            if (generation != self.generation_session or client is not self.client
                    or url != self.url_pour_apercu(reference)):
                return None
            self.cache_apercu = (cle, time.monotonic() + 120, image)
            return image
        finally:
            self.apercu_en_cours = False

    def entetes_pilotage(self):
        return {**self.client._web_headers(),
                **self.client.anycubic_auth.get_auth_headers(with_token=True)}

    def cible_en_ligne(self):
        if (self.client is not None and self.cible and self.etat == "disponible"
                and self.selection in self.imprimantes and identifiant(self.cible[0])
                and chiffre(self.imprimantes[self.selection].get("device_status")) == 1):
            return self.cible[0]
        return None

    async def ouvrir_camera(self, session, lecteur, reference):
        async with self.lock:
            cible = self.cible_en_ligne()
            if cible is None or self.selection != reference:
                return "indisponible", None
            client = self.client
            revision = client.revision
            budget = client._cloud_request_budget

            async def envoyer(action):
                try:
                    await budget.acquire()
                    if action == "ouvrir" and (client.revision != revision or cible != self.cible_en_ligne()):
                        raise ValueError("Cible caméra modifiée")
                    entetes = {**client._web_headers(), **client.anycubic_auth.get_auth_headers(with_token=True)}
                    return await transmettre_camera(entetes, action, cible)
                except AnycubicRateLimited as erreur:
                    budget.defer(erreur.retry_after)
                    raise

            return await self.camera.ouvrir(session, lecteur, envoyer)

    def tache_active_pilotable(self, action):
        tache = self.releves.tache
        phase = self.releves.machine.get("statut", {}).get("valeur")
        if (self.etat == "disponible" and self.client and self.cible and self.selection
                and identifiant(self.cible[0]) and identifiant(tache)
                and isinstance(action, str) and phase in PHASES_PILOTABLES.get(action, ())):
            return tache, phase
        return None

    async def verifier_pilotage(self, action, etat):
        maintenant = time.monotonic()
        budget = self.client._cloud_request_budget
        try:
            await budget.acquire()
        except AnycubicRateLimited:
            return False
        try:
            reponse = objet(await lire_details(self.entetes_pilotage(), self.cible[0]))
        except AnycubicRateLimited as erreur:
            budget.defer(erreur.retry_after)
            return False
        except Exception:
            return False
        if chiffre(reponse.get("code")) != 1 or time.monotonic() - maintenant > 10:
            return False
        details = objet(reponse.get("data"))
        projet = objet(details.get("project"))
        tache, phase = etat
        code, pause = {"en_cours": (1, 0), "en_pause": (1, 1),
                       "prechauffage": (6, 0), "nivellement": (9, 0)}[phase]
        return (chiffre(details.get("id")) == self.cible[0]
                and chiffre(projet.get("id", projet.get("taskid"))) == tache
                and self.tache_active_pilotable(action) == etat
                and chiffre(projet.get("print_status")) == code and chiffre(projet.get("pause")) == pause)

    async def lire_etat_pilotage(self, action):
        async with self.lock:
            etat = self.tache_active_pilotable(action)
            if etat is None:
                return {}
            tache, phase = etat
            avant = self.etat_pilotage
            debut = time.monotonic()
            if avant and (avant[1]["imprimante"], avant[1]["tache"], avant[1]["phase"]) == (
                    self.selection, tache, phase) and debut - avant[0] < 5:
                return avant[1]
            if not await self.verifier_pilotage(action, etat):
                self.etat_pilotage = None
                return {}
            observation = {"imprimante": self.selection, "tache": tache, "phase": phase,
                           "luA": round(time.time() * 1000)}
            self.etat_pilotage = (debut, observation)
            return observation

    def consigne_disponible(self):
        """Renvoie (vrai, tâche) au repos ou en tâche ; rien si la machine n’est pas consignable."""
        phase = self.releves.machine.get("statut", {}).get("valeur")
        if not self.cible_en_ligne():
            return None
        if phase == "au_repos":
            return (True, None)
        if phase in ("en_cours", "en_pause") and identifiant(self.releves.tache):
            return (True, self.releves.tache)
        return None

    def ventilateurs_declares(self):
        """Champs des ventilateurs que la machine a déjà relevés : on ne vise jamais un canal absent."""
        return {champ for mesure, champ in VENTILATEURS.items() if self.releves.machine.get(mesure)}

    async def lire_consigne(self, cible, valeur):
        disponible = self.consigne_disponible()
        if disponible is None or cible not in CIBLES or entier_consigne(valeur) is None:
            raise ValueError("Consigne indisponible")
        tache = disponible[1]
        detail = objet(await self.lire_cloud_bornee(lire_details, self.cible[0]))
        apres = self.consigne_disponible()
        if apres is None or apres[1] != tache:
            raise ValueError("État modifié")
        # Le détail lu à l’instant doit confirmer le mode et la tâche du dernier relevé : une impression
        # lancée depuis la machine entre-temps ne passe ni pour un repos ni pour l’ancienne tâche.
        if mode_detail(detail) != (("repos", None) if tache is None else ("impression", tache)):
            raise ValueError("État modifié")
        projet = objet(detail.get("project")) if tache is not None else None
        limites = {**(limites_impression(projet) if projet is not None else limites_repos(detail)),
                   **(limites_vitesse(projet) if projet is not None else {}),
                   **limites_ventilation(projet, self.ventilateurs_declares()), **limites_eclairage()}
        verdict = analyser(cible, valeur, limites)
        if verdict != "valide":
            return {"etat": verdict}
        plan = {"etat": "valide", "imprimante": self.selection, "cible": cible, "valeur": valeur,
                "tache": tache, "limite": limites[CIBLES[cible]], "luA": round(time.time() * 1000)}
        contenu = json.dumps([cible, valeur, self.selection, tache, self.client.revision], sort_keys=True)
        plan["preuve"] = hashlib.blake2s(contenu.encode(), key=self.cle_consigne, digest_size=16).hexdigest()
        return plan

    async def preparer_consigne(self, cible, valeur):
        async with self.lock:
            try:
                return await self.lire_consigne(cible, valeur)
            except Exception:
                return {}

    async def executer_consigne(self, ordre):
        async with self.lock:
            expire = ordre.get("expireA")
            cible, valeur = ordre.get("cible"), ordre.get("valeur")
            champs = {"action", "imprimante", "cible", "valeur", "tache", "preuve", "expireA"}
            if (set(ordre) != champs or ordre["imprimante"] != self.selection
                    or type(expire) is not int or not 0 < expire - time.time() * 1000 <= 60_000
                    or cible not in CIBLES or entier_consigne(valeur) is None
                    or ordre["action"] != ACTION_FAMILLE[famille(cible)]):
                return "rejetee"
            disponible = self.consigne_disponible()
            if disponible is None or disponible[1] != ordre["tache"]:
                return "rejetee"
            maintenant = time.monotonic()
            self.dernieres_consignes = {
                cle: instant for cle, instant in self.dernieres_consignes.items() if maintenant - instant < 5
            }
            if self.cible[0] in self.dernieres_consignes or len(self.dernieres_consignes) >= 64:
                return "rejetee"
            try:
                plan = await self.lire_consigne(cible, valeur)
                if plan.get("preuve") != ordre["preuve"]:
                    return "rejetee"
                verifie = time.monotonic()
                await self.client._cloud_request_budget.acquire()
            except Exception:
                return "rejetee"
            envoi = time.monotonic()
            dernier_envoi = self.dernieres_consignes.get(self.cible[0])
            if (self.consigne_disponible() is None or self.consigne_disponible()[1] != ordre["tache"]
                    or envoi - verifie > 5 or time.time() * 1000 >= expire
                    or (dernier_envoi is not None and envoi - dernier_envoi < 5)):
                return "rejetee"
            # L’écart de cinq secondes part de l’envoi à Anycubic, pas du début du prévol.
            self.dernieres_consignes[self.cible[0]] = envoi
            try:
                return await transmettre_consigne(self.entetes_pilotage(), self.cible[0], ordre["tache"],
                                                  cible, valeur)
            except AnycubicRateLimited as erreur:
                self.client._cloud_request_budget.defer(erreur.retry_after)
                return "rejetee"

    async def executer_commande(self, ordre):
        async with self.lock:
            self.etat_pilotage = None
            tache = ordre.get("tache")
            expire = ordre.get("expireA")
            action = ordre.get("action")
            etat = self.tache_active_pilotable(action)
            if (set(ordre) != {"action", "imprimante", "tache", "expireA"}
                    or type(expire) is not int or not 0 < expire - time.time() * 1000 <= 60_000
                    or not identifiant(tache) or ordre.get("imprimante") != self.selection
                    or etat is None or tache != etat[0] or not await self.verifier_pilotage(action, etat)):
                return "rejetee"
            budget = self.client._cloud_request_budget
            verifie = time.monotonic()
            try:
                await budget.acquire()
            except AnycubicRateLimited:
                return "rejetee"
            if self.tache_active_pilotable(action) != etat or time.monotonic() - verifie > 5 or time.time() * 1000 >= expire:
                return "rejetee"
            try:
                return await transmettre_commande(self.entetes_pilotage(), action, self.cible[0], tache)
            except AnycubicRateLimited as erreur:
                budget.defer(erreur.retry_after)
                return "incertaine"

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
        self.fiches_impressions.clear()
        self.etat = "session_refusee"
        self.parc = ParcMachines()
        await self.arreter_mqtt()
        await self.archiver_temperatures()
        self.client = None
        self.prochaine = time.monotonic() + 300
        return {"etat": "session_refusee"}

    async def lire_historique(self, ref, page):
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
            resultat = {"etat": "disponible", "fiche": {
                **contenu, "apercu": fiche["image"] is not None, "complet": complet,
                **({"reimprimable": True} if fiche.get("gcode") and contenu["etat"] in ("terminee", "arretee") else {}),
            }}
            fiche["cache"] = (time.monotonic() + (60 if complet else 10), resultat)
            return resultat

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

    async def renommer_imprimante(self, session, jeton, saisie, journal):
        if self.lock.locked():
            return "occupee"
        async with self.lock:
            ticket = self.tickets_renommage.get(jeton)
            if not ticket or ticket[0] != session:
                return "rejetee"
            _, expiration, selection, imprimante, ancien, nouveau = self.tickets_renommage.pop(jeton)
            if (saisie != "RENOMMER" or expiration <= time.monotonic() or selection != self.selection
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

    async def supprimer_fichier_imprimante(self, session, jeton, saisie, journal):
        if self.lock.locked():
            return "occupee"
        async with self.lock:
            ticket = self.tickets_stockage.get(jeton)
            if not ticket or ticket[0] != session:
                return "rejetee"
            _, expiration, contexte, source, reference, fichier = self.tickets_stockage.pop(jeton)
            if (saisie != "SUPPRIMER" or expiration <= time.monotonic()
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

    async def confirmer_modification_cloud(self, session, jeton, saisie, journal):
        if self.modification_cloud_en_cours or self.envoi_cloud_en_cours:
            return "occupee"
        self.modification_cloud_en_cours = True
        limite = time.monotonic() + 48
        try:
            async with self.lock:
                contexte = self.contexte_fichiers()
                try:
                    operation = self.gestion_fichiers.confirmer(session, contexte, jeton, saisie)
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

    def reglage_ace_mqtt_compatible(self, action, depuis, choix, contexte):
        if action == "modifier-bobine":
            seuil = (datetime.fromisoformat(depuis) - timedelta(seconds=15)).isoformat(
                timespec="milliseconds").replace("+00:00", "Z")
            boite = self.releves.ace.get(0, {})
            bobine = boite.get("emplacements", {}).get(choix["emplacement"], {})
            charge = boite.get("mesures", {}).get("emplacement_charge", {})
            mesures = [(charge, contexte["charge"])]
            mesures.extend((bobine.get(champ, {}), valeur) for champ, valeur in contexte["bobine"].items())
            return all(mesure.get("source") != "cloud_mqtt" or mesure["horodatage"] < seuil
                       or mesure["valeur"] == valeur for mesure, valeur in mesures)
        if action in ETATS_AVANT_RELAIS:
            champ, attendu = "relais", ETATS_AVANT_RELAIS[action]
            # Un état MQTT récent peut être plus fiable qu’un détail Cloud en retard.
            depuis = (datetime.fromisoformat(depuis) - timedelta(seconds=15)).isoformat(
                timespec="milliseconds").replace("+00:00", "Z")
        else:
            champ, attendu = "sechage", "inactif" if action == "secher" else "en_cours"
        for numero, boite in self.releves.ace.items():
            mesure = boite["mesures"].get(champ, {})
            if (mesure.get("source") == "cloud_mqtt" and mesure["horodatage"] >= depuis
                    and (numero != 0 or mesure["valeur"] != attendu)):
                return False
        return True

    async def lire_reglage_ace(self, action, depuis, choix):
        if (not isinstance(action, str)
                or action not in (ETATS_AVANT_SECHAGE.keys() | ETATS_AVANT_RELAIS.keys() | {"modifier-bobine"})
                or (not profil_admis(choix) if action == "modifier-bobine" else choix is not None)
                or not self.lancement_disponible()):
            raise ValueError("Imprimante ou réglage indisponible")
        async with asyncio.timeout(23):
            cible, detail = await self.lire_machine_pour_prevol(self.cible[0])
        if action == "modifier-bobine":
            plan = prevol_emplacement(choix, cible, detail)
        else:
            calculer = prevol_relais if action in ETATS_AVANT_RELAIS else prevol_sechage
            plan = calculer(action, cible, detail)
        if not self.lancement_disponible() or not self.reglage_ace_mqtt_compatible(action, depuis, choix, plan["contexte"]):
            raise ValueError("État modifié")
        contenu = json.dumps([action, choix, self.selection, self.client.revision, plan], sort_keys=True)
        preuve = hashlib.blake2s(contenu.encode(), key=self.cle_reglage_ace, digest_size=16).hexdigest()
        return {"imprimante": self.selection, "preuve": preuve, **plan}

    async def preparer_reglage_ace(self, action, choix=None):
        async with self.lock:
            try:
                plan = await self.lire_reglage_ace(action, date(), choix)
                plan.pop("contexte")
                return plan
            except Exception:
                return {}

    async def executer_reglage_ace(self, ordre):
        async with self.lock:
            expire = ordre.get("expireA")
            champs = {"action", "imprimante", "preuve", "expireA"}
            choix = ordre.get("choix")
            if ordre.get("action") == "modifier-bobine":
                champs.add("choix")
            if (set(ordre) != champs
                    or ordre["imprimante"] != self.selection or type(expire) is not int
                    or not 0 < expire - time.time() * 1000 <= 60_000
                    or not self.lancement_disponible()):
                return "rejetee"
            imprimante, action = self.cible[0], ordre["action"]
            maintenant = time.monotonic()
            self.derniers_reglages_ace = {
                cle: instant for cle, instant in self.derniers_reglages_ace.items() if maintenant - instant < 30
            }
            depuis = date()
            try:
                plan = await self.lire_reglage_ace(action, depuis, choix)
                if plan["preuve"] != ordre["preuve"]:
                    return "rejetee"
                if (imprimante, action) in self.derniers_reglages_ace or len(self.derniers_reglages_ace) >= 64:
                    return "rejetee"
                verifie = time.monotonic()
                await self.client._cloud_request_budget.acquire()
            except Exception:
                return "rejetee"
            if (not self.lancement_disponible() or time.monotonic() - verifie > 5 or time.time() * 1000 >= expire
                    or not self.reglage_ace_mqtt_compatible(action, depuis, choix, plan["contexte"])):
                return "rejetee"
            self.derniers_reglages_ace[imprimante, action] = time.monotonic()
            try:
                if action == "modifier-bobine":
                    return await transmettre_emplacement(self.entetes_pilotage(), imprimante, choix)
                transmettre = transmettre_relais if action in ETATS_AVANT_RELAIS else transmettre_sechage
                return await transmettre(self.entetes_pilotage(), action, imprimante)
            except AnycubicRateLimited as erreur:
                self.client._cloud_request_budget.defer(erreur.retry_after)
                return "incertaine"

    def operation_filament(self):
        return self.operations_filament.get(self.cible[0]) if self.cible else None

    def filament_en_cours(self):
        operation = self.operation_filament()
        return operation is not None and operation.verrouille()

    def etat_ace_mqtt(self):
        # Comparer les valeurs qui désignent le trajet, le boîtier et la bobine, sans les mesures de confort.
        def utiles(mesures, noms):
            return {nom: mesures[nom]["valeur"] for nom in noms
                    if mesures.get(nom, {}).get("source") == "cloud_mqtt"}

        return {numero: (boite["modele"], utiles(boite["mesures"], ("sechage", "emplacement_charge")),
                         {slot: utiles(mesures, ("occupation", "matiere", "couleurs"))
                          for slot, mesures in boite["emplacements"].items()})
                for numero, boite in self.releves.ace.items()}

    async def lire_filament(self, action, choix):
        if (not isinstance(action, str) or action not in ORDRES_FILAMENT or not self.lancement_disponible()
                or (action == "charger" and not emplacement_admis(choix))
                or (action == "decharger" and choix is not None)):
            raise ValueError("Commande de filament indisponible")
        mqtt = self.etat_ace_mqtt()
        async with asyncio.timeout(23):
            cible, detail = await self.lire_machine_pour_prevol(self.cible[0])
        if not self.lancement_disponible() or mqtt != self.etat_ace_mqtt():
            raise ValueError("État modifié")
        plan = prevol_filament(action, choix, cible, detail)
        contenu = json.dumps([action, self.selection, self.client.revision, plan], sort_keys=True)
        preuve = hashlib.blake2s(contenu.encode(), key=self.cle_filament, digest_size=16).hexdigest()
        plan.pop("contexte")
        return {"imprimante": self.selection, "preuve": preuve, **plan}

    async def preparer_filament(self, action, choix):
        async with self.lock:
            try:
                return await self.lire_filament(action, choix)
            except Exception:
                return {}

    async def executer_filament(self, ordre):
        async with self.lock:
            expire = ordre.get("expireA")
            if (set(ordre) != {"action", "imprimante", "preuve", "expireA", "choix"}
                    or ordre["imprimante"] != self.selection or type(expire) is not int
                    or not 0 < expire - time.time() * 1000 <= 60_000
                    or not self.lancement_disponible()):
                return "rejetee"
            imprimante, action = self.cible[0], ordre["action"]
            if imprimante not in self.operations_filament and len(self.operations_filament) >= 64:
                return "rejetee"
            derniere = self.operation_filament()
            if derniere and time.monotonic() - derniere.debut < 15:
                return "rejetee"
            mqtt = self.etat_ace_mqtt()
            try:
                plan = await self.lire_filament(action, ordre["choix"])
                if plan["preuve"] != ordre["preuve"]:
                    return "rejetee"
                verifie = time.monotonic()
                await self.client._cloud_request_budget.acquire()
            except Exception:
                return "rejetee"
            if (not self.lancement_disponible() or time.monotonic() - verifie > 5
                    or time.time() * 1000 >= expire or mqtt != self.etat_ace_mqtt()):
                return "rejetee"

            emplacement = plan["emplacement"]
            self.operations_filament[imprimante] = OperationFilament(action, emplacement, time.monotonic())
            try:
                resultat = await transmettre_filament(self.entetes_pilotage(), action, imprimante, emplacement)
            except AnycubicRateLimited as erreur:
                self.client._cloud_request_budget.defer(erreur.retry_after)
                resultat = "rejetee"
            if resultat == "rejetee" and self.operations_filament[imprimante].phase == "attente":
                del self.operations_filament[imprimante]
            return resultat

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

    async def associer(self, email, password):
        async with self.lock:
            if PROFIL != "profil_disponible":
                return False
            invalider = None
            if self.dossier_selection is not None:
                invalider = partial(preference_selection.suspendre, self.dossier_selection)
            try:
                await self.compte.configure(self.session, email, password, avant_enregistrement=invalider)
            except ValueError:
                return False
            await self.reinitialiser_session()
            self.sel_catalogue = secrets.token_bytes(32)
            return True

    async def reconnecter(self):
        async with self.lock:
            if PROFIL != "profil_disponible":
                return False
            try:
                await self.compte.reconnect(self.session)
            except ValueError:
                return False
            # La reconnexion porte sur le compte, quelle que soit la cible précédente.
            compte, selection = self.compte_catalogue, self.selection
            await self.reinitialiser_session()
            if identifiant(compte):
                self.compte_catalogue, self.selection = compte, selection
            return True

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


async def application():
    coffre_compte = IdentifiantsCoffre.ouvrir() if os.environ.get("ATELIER3D_COMPTE_COFFRE") == "1" else None
    session = aiohttp.ClientSession(timeout=aiohttp.ClientTimeout(total=10),
                                    skip_auto_headers={"User-Agent"})
    dossier_prive = donnees("private")
    coffre_fiches = ouvrir_canal_filaments()
    fiches = FichesFilament(dossier_prive, coffre=coffre_fiches)
    suivi = Suivi(session, ArchivesThermiques(dossier_prive), fiches, FileAttente(dossier_prive),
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
        if reference is not None and (len(req.query) != 1 or not ID_FICHE_FILAMENT.fullmatch(reference)):
            raise web.HTTPBadRequest()
        if reference is None and req.query:
            raise web.HTTPBadRequest()
        try:
            locales = await asyncio.to_thread(fiches.lire)
        except (OSError, ValueError):
            raise web.HTTPServiceUnavailable() from None
        fabricants = [{k: v for k, v in fiche.items() if k != "skus"} for fiche in FABRICANT]
        if reference is None:
            return web.json_response({"fiches": [{"id": f["id"], "nom": f["nom"], "locale": True} for f in locales] +
                                               [{"id": f["id"], "nom": f["nom"], "locale": False} for f in fabricants]})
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
            identifiant = await asyncio.to_thread(fiches.modifier, await req.json())
        except ValueError:
            raise web.HTTPBadRequest() from None
        except OSError:
            raise web.HTTPServiceUnavailable() from None
        return web.json_response({"id": identifiant})

    app.router.add_get("/filaments", lire_filaments, allow_head=False)
    app.router.add_post("/filaments/modifier", modifier_filaments)
    if commandes_actives:
        async def etat_pilotage(req):
            corps = objet(await req.json())
            if set(corps) != {"action"}:
                raise web.HTTPBadRequest()
            return web.json_response(await suivi.lire_etat_pilotage(corps["action"]))

        async def executer(req):
            ordre = objet(await req.json())
            return web.json_response({"resultat": await suivi.executer_commande(ordre)})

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
            champs = {"action", "choix"} if corps.get("action") == "modifier-bobine" else {"action"}
            if set(corps) != champs:
                raise web.HTTPBadRequest()
            return web.json_response(await suivi.preparer_reglage_ace(corps["action"], corps.get("choix")))

        async def executer_reglage_ace(req):
            ordre = objet(await req.json())
            if not reference_admise(ordre.get("preuve")):
                raise web.HTTPBadRequest()
            return web.json_response({"resultat": await suivi.executer_reglage_ace(ordre)})

        async def prevol_filament(req):
            corps = objet(await req.json())
            if set(corps) != {"action", "choix"}:
                raise web.HTTPBadRequest()
            return web.json_response(await suivi.preparer_filament(corps["action"], corps["choix"]))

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
            if set(corps) not in ({"session", "jeton"}, {"session", "jeton", "saisie"}):
                return web.json_response({"etat": "rejetee"}, status=400)
            resultat = await suivi.confirmer_modification_cloud(corps["session"], corps["jeton"], corps.get("saisie"), journal)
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
            if set(corps) != {"session", "jeton", "saisie"}:
                return web.json_response({"etat": "rejetee"}, status=400)
            etat = await suivi.mutation_notifications(suivi.notifications.confirmer_effacement,
                corps["session"], corps["jeton"], corps["saisie"], journal)
            return web.json_response({"etat": etat})

        app.router.add_post("/notifications/lire", marquer_notifications)
        app.router.add_post("/notifications/effacer/preparer", preparer_effacement_notifications)
        app.router.add_post("/notifications/effacer", effacer_notifications)
        app.router.add_post("/fichiers-cloud/gestion/preparer", preparer_modification_cloud)
        app.router.add_post("/fichiers-cloud/gestion/confirmer", confirmer_modification_cloud)
        app.router.add_post("/pilotage/journal", noter)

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
        image = await suivi.lire_apercu(reference)
        if not image:
            return web.json_response({}, status=404)
        return web.json_response({"png": base64.b64encode(image).decode("ascii")})

    async def impressions(req):
        ref = req.query.get("imprimante", "")
        page = chiffre(req.query.get("page"))
        if not re.fullmatch(r"[a-f0-9]{32}", ref) or page is None or not 1 <= page <= 1000:
            raise web.HTTPBadRequest()
        return web.json_response(await suivi.lire_historique(ref, page))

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
        if (len(req.query) != 2 or not re.fullmatch(r"(?:racine|[a-f0-9]{32})", ref)
                or page is None or not 1 <= page <= 1000):
            raise web.HTTPBadRequest()
        return web.json_response(await suivi.lire_fichiers(ref, page))

    async def file_attente(req):
        imprimante = req.query.get("imprimante")
        if len(req.query) != 1 or not reference_admise(imprimante):
            raise web.HTTPBadRequest()
        try:
            return web.json_response(await suivi.gerer_file_attente(imprimante), headers={"Cache-Control": "no-store"})
        except ValueError:
            raise web.HTTPConflict() from None
        except OSError:
            raise web.HTTPServiceUnavailable() from None

    async def modifier_file_attente(req):
        if not commandes_actives:
            raise web.HTTPForbidden()
        corps = objet(await req.json())
        if (req.query or set(corps) != {"imprimante", "action", "reference"} or corps["action"] not in ACTIONS_FILE_ATTENTE
                or not reference_admise(corps["imprimante"]) or not reference_admise(corps["reference"])):
            raise web.HTTPBadRequest()
        try:
            return web.json_response(await suivi.gerer_file_attente(**corps), headers={"Cache-Control": "no-store"})
        except ValueError:
            raise web.HTTPConflict() from None
        except OSError:
            raise web.HTTPServiceUnavailable() from None

    def reference_stockage_imprimante(req, champ, racine=False):
        source, ref = req.query.get("source"), req.query.get(champ, "")
        if (len(req.query) != 2 or source not in SOURCES_IMPRIMANTE
                or not (racine and ref == "racine") and not re.fullmatch(r"[a-f0-9]{32}", ref)):
            raise web.HTTPBadRequest()
        return source, ref

    async def fichiers_imprimante(req):
        source, ref = reference_stockage_imprimante(req, "dossier", racine=True)
        return web.json_response(await suivi.lire_stockage_imprimante(source, ref))

    async def apercu_imprimante(req):
        source, ref = reference_stockage_imprimante(req, "ref")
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
        if (set(corps) != {"session", "jeton", "saisie"} or corps["saisie"] != "SUPPRIMER"
                or not isinstance(corps["session"], str) or not re.fullmatch(r"[a-f0-9]{64}", corps["session"])
                or not isinstance(corps["jeton"], str) or not re.fullmatch(r"[a-f0-9]{32}", corps["jeton"])):
            raise web.HTTPBadRequest()
        resultat = await suivi.supprimer_fichier_imprimante(corps["session"], corps["jeton"], corps["saisie"], journal)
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
        if (set(corps) != {"session", "jeton", "saisie"} or corps["saisie"] != "RENOMMER"
                or not isinstance(corps["session"], str) or not re.fullmatch(r"[a-f0-9]{64}", corps["session"])
                or not isinstance(corps["jeton"], str) or not re.fullmatch(r"[a-f0-9]{32}", corps["jeton"])):
            raise web.HTTPBadRequest()
        resultat = await suivi.renommer_imprimante(corps["session"], corps["jeton"], corps["saisie"], journal)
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
    app.router.add_get("/file-attente", file_attente, allow_head=False)
    app.router.add_post("/file-attente/modifier", modifier_file_attente)
    app.router.add_get("/fichiers-imprimante", fichiers_imprimante, allow_head=False)
    app.router.add_get("/fichiers-imprimante/apercu", apercu_imprimante, allow_head=False)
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


if __name__ == "__main__":
    os.umask(0o077)
    logging.disable(logging.CRITICAL)
    donnees("private").mkdir(parents=True, exist_ok=True, mode=0o700)
    web.run_app(application(), path=sys.argv[1], access_log=None, print=None, shutdown_timeout=2)
