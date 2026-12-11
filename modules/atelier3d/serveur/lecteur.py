# SPDX-License-Identifier: GPL-3.0-or-later
"""Atelier Cloud isolé sur un socket local. Le MQTT reste réservé aux lectures."""
import sys

# Version minimale (#110) : les dépendances épinglées (multidict, pycparser) et asyncio.timeout exigent Python 3.11.
# Le contrôle précède leur import pour signaler la cause au portail plutôt qu’une erreur d’import obscure.
VERSION_PYTHON_MINIMALE = (3, 11)
if sys.version_info < VERSION_PYTHON_MINIMALE:
    print("atelier:python_trop_ancien", file=sys.stderr, flush=True)
    sys.exit(78)

from anycubic.vendor_config import load_vendor_config

# Le client historique initialise le profil de signature lors de son import.
try:
    PROFIL = "profil_disponible" if load_vendor_config() else "materiel_client_absent"
except (OSError, ValueError, TypeError, AttributeError):
    PROFIL = "profil_invalide"

import asyncio
import logging
import os
import re
import secrets
import ssl
import time
from contextlib import suppress
from functools import partial
from aiohttp import web
from paho.mqtt import client as mqtt
from atelier.dossiers import donnees
from anycubic.account_auth import AccountAuth
from atelier import selection as preference_selection
from anycubic.http_transport import AnycubicHTTPUnauthorized, AnycubicRateLimited, CloudHTTPTransport
from anycubic.session_api import SessionRecovery
from anycubic_cloud_api.const.api_endpoints import API_ENDPOINT
from anycubic_cloud_api.const.mqtt import MQTT_HOST, MQTT_PORT, MQTT_ROOT_TOPIC_PLUS, MQTT_ROOT_TOPIC_PRINTER
from anycubic_cloud_api.exceptions.exceptions import AnycubicAuthError, AnycubicMQTTClientError
from anycubic_cloud_api.models.auth import AnycubicAuthMode
from bilan_mqtt import DELAI_BILAN_S, BilanMqtt, sonder, trier
from tls_mqtt import contexte_tls
from capture_rapports import CaptureRapports, etiquette
from constats_diagnostic import ecart_horloge
from entretien import cumuls_entretien
from fiches_filament import REGLAGES_ACE_DEFAUT
from etat_impression import PHASES_ACTIVES, TERMINAUX
from fichiers_imprimante import TAILLE_RAPPORT_APERCU, CatalogueImprimante, RapportsFichiers
from gestion_fichiers_cloud import GestionFichiers
from boite_notifications import BoiteNotifications
from notes_micrologiciel import NotesMicrologiciel
from notes_historique import NotesHistorique
from parc import ParcMachines
from pilotage import identifiant, transmettre_sonde
from commandes_appareil import Axes, ConsultationIA, SuiviAppareil, route_rapport
from mise_a_jour import SuiviVersions
from timelapses import CatalogueVideos
from releves import Releves, date, chiffre, objet
from routes_lecteur import creer_application
from suivi_catalogue import SuiviCatalogue
from suivi_historique import SuiviHistorique
from suivi_pilotage import SuiviPilotage
from suivi_fichiers import SuiviFichiers
from suivi_lancements import SuiviLancements

SILENCE_MQTT_S = 300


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


class Suivi(SuiviAppareil, SuiviCatalogue, SuiviHistorique, SuiviPilotage, SuiviFichiers, SuiviLancements):
    def __init__(self, session, archives_thermiques=None, fiches_filament=None, *,
                 coffre_compte=None, dossier_selection=None):
        self.session = session
        self.fiches_filament = fiches_filament
        self.archives_thermiques = archives_thermiques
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
        self.sonde_acceptee = False
        self.bilan_mqtt = BilanMqtt(lambda code: journal_mqtt(code))
        self.pages_impressions = {}
        self.cache_historique_dates = {}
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
        self.axes = Axes()
        self.ia = ConsultationIA()
        self.axes_qualifies = False
        self.ia_qualifiee = False
        self.videos = CatalogueVideos()
        self.versions = SuiviVersions()
        self.cle_apercu = secrets.token_bytes(32)
        self.cache_apercu = None
        self.apercu_en_cours = False
        self.notes_micrologiciel = NotesMicrologiciel()
        self.notes_historique = NotesHistorique(dossier_selection) if dossier_selection is not None else None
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

    async def arreter_mqtt(self, etat="non_tente"):
        self.axes.deconnecter()
        self.ia = ConsultationIA()
        self.versions.rapports.clear()
        self.sonde_acceptee = False
        self.prochaine_sonde = 0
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
                    # L’abonnement observe seulement les messages entrants.
                    self.bilan_mqtt.abonne(self.abonnement_mqtt, refuses)
                    boucle.call_later(DELAI_BILAN_S + 1, lambda: client is self.mqtt and self.etat_flux_mqtt(time.monotonic()))
                else:
                    self.axes.deconnecter()
                    self.ia = ConsultationIA()
                    self.versions.rapports.clear()
                    journal_mqtt("mqtt_connexion_indisponible")
                    self.bilan_mqtt.arrete()
                    self.reinitialiser_stockage_imprimante()

        def refuser(client):
            if client is self.mqtt:
                journal_mqtt("mqtt_broker_refuse")
                self.prochaine_mqtt = time.monotonic() + 300
                asyncio.create_task(self.arreter_mqtt("mqtt_refuse"))

        def arrivee(client, sort, rapport, sujet):
            if client is self.mqtt:
                self.bilan_mqtt.compter(sort)
                if rapport is not None:
                    if sort == "accepte":
                        instant = time.monotonic()
                        ecart = ecart_horloge(rapport.get("timestamp"), time.time())
                        route = route_rapport(sujet, type_machine, cle)
                        if route:
                            canal, chemin = route
                            if ecart is not None and -10 <= ecart <= 1:
                                if canal == "app" and chemin in ("axis/report", "status/report"):
                                    self.axes.observer(rapport, instant)
                                self.versions.observer(chemin, rapport, instant)
                            if chemin == "aiSettings/report":
                                self.ia.observer(rapport, instant)
                            if chemin == "file/report":
                                self.videos.observer(rapport)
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
            boucle.call_soon_threadsafe(arrivee, client, sort, contenu, rapport.topic)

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

    async def sonder_appareil(self, reference):
        """Une demande d’état (lecture de l’éclairage) au plus toutes les dix minutes, imprimante en ligne."""
        imprimante, cloud = self.cible_en_ligne(), self.client
        client = self.mqtt
        if reference != self.selection or not client or self.mqtt_etat != "mqtt_connecte" or imprimante is None:
            return False
        if time.monotonic() < self.prochaine_sonde:
            return self.sonde_acceptee
        self.prochaine_sonde = time.monotonic() + 600

        async def envoyer():
            await cloud._cloud_request_budget.acquire()
            if (client is not self.mqtt or cloud is not self.client or reference != self.selection
                    or imprimante != self.cible_en_ligne()):
                return None
            return await transmettre_sonde(self.entetes_pilotage(), imprimante)

        acceptee = await sonder(envoyer, journal_mqtt)
        if client is not self.mqtt or reference != self.selection:
            return False
        self.sonde_acceptee = acceptee
        return acceptee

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
            seuils_humidite = REGLAGES_ACE_DEFAUT["seuils_humidite"]
            if self.fiches_filament is not None:
                with suppress(OSError, ValueError):
                    fiches = await asyncio.to_thread(self.fiches_filament.lire)
                with suppress(OSError, ValueError):
                    compte, machine = self.contexte_filaments(self.selection)
                    reglages_ace = await asyncio.to_thread(self.fiches_filament.lire_reglages_ace, compte, machine)
                    seuils_humidite = reglages_ace["seuils_humidite"]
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
                    "appareil": {"axes": bool(self.axes_qualifies and self.axes_disponibles()),
                                 "lecture_ia": bool(self.ia_qualifiee and self.axes_disponibles()),
                                 "ia": self.ia.lire(time.monotonic()),
                                 "references": sorted(self.axes.references),
                                 "position": self.axes.coordonnees(time.monotonic()),
                                 "resultat": self.axes.resultat},
                    "camera_disponible": self.cible_en_ligne() is not None,
                    "parc": parc,
                    "relecture_s": max(0, round(self.prochaine - time.monotonic())),
                    "filament_ace": operation.public(time.monotonic()) if operation and catalogue_actif else None,
                    "apercu_impression": self.reference_apercu(),
                    **self.releves.public(fiches, seuils_humidite)}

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


async def application():
    return await creer_application(Suivi, journal_mqtt)


if __name__ == "__main__":
    os.umask(0o077)
    logging.disable(logging.CRITICAL)
    donnees("private").mkdir(parents=True, exist_ok=True, mode=0o700)
    web.run_app(application(), path=sys.argv[1], access_log=None, print=None, shutdown_timeout=2)
