"""Bail de visionnement et arrêt automatique du flux temporaire Agora."""

import asyncio
import base64
import binascii
from dataclasses import dataclass, field
import math
import re
import time
from uuid import uuid4

DUREE_PRESENCE = 50
DUREE_MAX = 180
DELAI_ARRET = 20
DELAI_OUVERTURE = 10
DELAI_CLOUD = 12
# Sans étape MQTT de démarrage dans ce délai, l’imprimante est signalée muette au journal (#892).
DELAI_MUETTE = 15
LIMITES = {
    "appid": r"[a-fA-F0-9]{32}",
    "channel": r"[-A-Za-z0-9_.]{1,64}",
    "rtc_token": r"[-A-Za-z0-9+_/=]{1,4096}",
    "encryption_key": r"[\x21-\x7e]{1,128}",
    "encryption_kdf_salt": r"[A-Za-z0-9+/=]{44}",
}


def code_cloud(reponse):
    code = reponse.get("code") if isinstance(reponse, dict) else None
    return code if type(code) is int else None


def depuis(debut):
    """Millisecondes écoulées depuis la demande : seule mesure, avec des codes fixes, envoyée au journal."""
    return max(0, round((time.monotonic() - debut) * 1000))


def identifiant_agora(valeur):
    if isinstance(valeur, str) and re.fullmatch(r"[0-9]{1,10}", valeur):
        valeur = int(valeur)
    return valeur if type(valeur) is int and 0 < valeur <= 0xFFFFFFFF else None


# Raisons d’échec de l’ouverture, reconnues d’après la forme de la réponse du Cloud. Aucune valeur de la
# réponse n’est reprise : seul l’identifiant fixe de la raison part vers le navigateur.
RAISONS = ("transport_non_pris_en_charge", "identifiants_absents", "reponse_inattendue")


def raison_echec(reponse):
    data = reponse.get("data") if code_cloud(reponse) == 1 else None
    if not isinstance(data, dict):
        return "reponse_inattendue"
    bloc = data.get("shengwang")
    if bloc is None:
        # Un bloc `token` (région, clés temporaires) annonce un flux Amazon Kinesis Video, non pris en charge.
        return "transport_non_pris_en_charge" if isinstance(data.get("token"), dict) else "identifiants_absents"
    if isinstance(bloc, dict) and any(bloc.get(c) in (None, "") for c in (*LIMITES, "client_uid", "encryption_mode")):
        return "identifiants_absents"
    return "reponse_inattendue"


def identifiant_demande(reponse):
    data = reponse.get("data") if code_cloud(reponse) == 1 else None
    msgid = data.get("msgid") if isinstance(data, dict) else None
    return msgid if isinstance(msgid, str) and re.fullmatch(r"[-\w.]{1,128}", msgid, re.ASCII) else None


# Étapes de démarrage que l’imprimante annonce par MQTT (type video, action startCapture) pour la demande en cours.
# Les clés sont les états du fournisseur (« pushStoped » s’écrit ainsi chez lui) ; les valeurs, nos identifiants.
ETAPES_MQTT = {
    "done": "acquittee", "initSuccess": "initialisee", "joinSuccess": "canal_rejoint", "pushStarted": "envoi_demarre",
    "pushStoped": "envoi_arrete", "pushStopped": "envoi_arrete",
    "initFailed": "initialisation_echouee", "pushFailed": "capture_echouee",
}
SEQUENCE = ("acquittee", "initialisee", "canal_rejoint", "envoi_demarre")
ECHECS = ("initialisation_echouee", "capture_echouee")


def diagnostic_etapes(demande, session, vues):
    """Liste ordonnée {id, etat} : « ok », « echec » ou « attente ». Rien n’est tiré de la réponse du Cloud."""
    lignes = [{"id": "demande", "etat": "ok" if demande else "echec"}]
    if demande:
        lignes.append({"id": "session", "etat": "ok" if session else "echec"})
    if session:
        lignes += [{"id": e, "etat": "ok" if e in vues else "attente"} for e in SEQUENCE]
        lignes += [{"id": e, "etat": "echec"} for e in ECHECS if e in vues]
        if "envoi_arrete" in vues:
            lignes.append({"id": "envoi_arrete", "etat": "ok"})
    return lignes


def session_agora(reponse):
    data = reponse.get("data") if code_cloud(reponse) == 1 else None
    bloc = data.get("shengwang") if isinstance(data, dict) else None
    if not isinstance(bloc, dict):
        return None
    resultat = {champ: bloc.get(champ) for champ in LIMITES}
    if any(not isinstance(resultat[k], str) or not re.fullmatch(motif, resultat[k]) for k, motif in LIMITES.items()):
        return None
    mode = bloc.get("encryption_mode")
    if mode not in ("AES_128_GCM2", "AES_256_GCM2"):
        return None
    try:
        if len(base64.b64decode(resultat["encryption_kdf_salt"], validate=True)) != 32:
            return None
    except (ValueError, binascii.Error):
        return None
    uid = identifiant_agora(bloc.get("client_uid"))
    appareil = data.get("shengwang_device")
    uid_imprimante = identifiant_agora(appareil.get("uid")) if isinstance(appareil, dict) else None
    if uid is None or uid == uid_imprimante or (isinstance(appareil, dict) and "uid" in appareil and uid_imprimante is None):
        return None
    return {**resultat, "client_uid": uid, "printer_uid": uid_imprimante,
            "encryption_mode": mode.lower().replace("_", "-"), "duree_s": DUREE_MAX}


@dataclass
class Lecture:
    cle: tuple = field(repr=False)
    envoyer: object = field(repr=False)
    expire: float
    fin_presence: float
    arret: bool = False
    evenement_arret: dict | None = None
    msgid: str | None = field(default=None, repr=False)
    vues: set = field(default_factory=set)
    debut: float = 0.0
    autre_signalee: bool = False


class CameraAgora:
    def __init__(self, journal, signaler=lambda code: None):
        self.journal = journal
        # Journal technique du conteneur : codes fixes du catalogue, suivis au plus d’une durée en millisecondes.
        self.signaler = signaler
        self.guet = None
        self.verrou = asyncio.Lock()
        self.lecture = None
        self.minuterie = None
        self.derniere_ouverture = float("-inf")
        self.departs = {}
        self.arret_service = False
        # Diagnostic de la dernière ouverture : conservé après la fermeture pour expliquer un échec tardif.
        self.dernier = None

    def observer(self, rapport):
        """Retient l’étape MQTT de démarrage de la demande en cours, sans garder le contenu du rapport."""
        lecture = self.lecture
        if (lecture is None or lecture.msgid is None or not isinstance(rapport, dict)
                or rapport.get("type") != "video" or rapport.get("action") != "startCapture"):
            return
        etape = ETAPES_MQTT.get(rapport.get("state")) if isinstance(rapport.get("state"), str) else None
        if not etape:
            return
        if str(rapport.get("msgid")) != lecture.msgid:
            # L’imprimante parle, mais pas de cette demande : à distinguer d’une imprimante muette (#892).
            if not lecture.autre_signalee:
                lecture.autre_signalee = True
                self.signaler("camera_etape_autre_demande")
            return
        if etape not in lecture.vues:
            lecture.vues.add(etape)
            self.signaler(f"camera_etape_{etape}:{depuis(lecture.debut)}")

    def _guetter(self, lecture):
        async def guetter():
            await asyncio.sleep(DELAI_MUETTE)
            if self.lecture is lecture and not lecture.arret and not lecture.vues:
                self.signaler("camera_imprimante_muette")
        if self.guet is not None:
            self.guet.cancel()
        self.guet = asyncio.create_task(guetter())

    async def diagnostic(self, session, lecteur):
        """(état, étapes) du lecteur demandé, lus sous le verrou ; les étapes restent après la fermeture."""
        async with self.verrou:
            ouverte = self.lecture is not None and self.lecture.cle == (session, lecteur)
            dernier = self.dernier
            etapes = diagnostic_etapes(*dernier[1:]) if dernier and dernier[0] == (session, lecteur) else None
            return ("ouverte" if ouverte else "fermee"), etapes

    def _planifier(self, lecture, delai):
        if self.minuterie is not None and self.minuterie is not asyncio.current_task():
            self.minuterie.cancel()
        self.minuterie = asyncio.create_task(self._a_echeance(lecture, delai))

    async def _a_echeance(self, lecture, delai):
        await asyncio.sleep(max(0, delai))
        async with self.verrou:
            if self.lecture is lecture:
                await self._fermer(lecture)

    def _oublier(self, cle):
        maintenant = time.monotonic()
        self.departs = {k: fin for k, fin in self.departs.items() if fin > maintenant}
        self.departs.pop(cle, None)
        if len(self.departs) >= 64:
            del self.departs[next(iter(self.departs))]
        self.departs[cle] = maintenant + DUREE_MAX

    async def _noter(self, evenement):
        try:
            await asyncio.to_thread(self.journal.noter, evenement)
        except (OSError, ValueError):
            return False
        return True

    async def _commencer(self, action):
        evenement = {"id": str(uuid4()), "date": int(time.time() * 1000), "action": action, "resultat": "en_cours"}
        return evenement if await self._noter(evenement) else None

    async def _terminer(self, evenement, resultat):
        if evenement:
            await self._noter({**evenement, "resultat": resultat})

    async def ouvrir(self, session, lecteur, envoyer):
        cle = (session, lecteur)
        async with self.verrou:
            maintenant = time.monotonic()
            if self.arret_service or self.departs.get(cle, 0) > maintenant:
                return "fermee", None
            if self.lecture or maintenant - self.derniere_ouverture < DELAI_OUVERTURE:
                return "occupee", None
            evenement = await self._commencer("ouvrir-camera")
            if evenement is None:
                return "journal_indisponible", None
            bail = min(DUREE_MAX, DUREE_PRESENCE)
            lecture = self.lecture = Lecture(cle, envoyer, maintenant + DUREE_MAX, maintenant + bail)
            self.dernier = None
            self.derniere_ouverture = maintenant
            self._planifier(lecture, bail)
            reponse = None
            lecture.debut = time.monotonic()
            self.signaler("camera_demande_envoyee")
            try:
                async with asyncio.timeout(DELAI_CLOUD):
                    reponse = await envoyer("ouvrir")
            except TimeoutError:
                self.signaler("camera_cloud_muet")
            except Exception:
                self.signaler("camera_demande_impossible")
            code = code_cloud(reponse)
            if code is not None and code != 1:
                # Un refus explicite n’a pas activé la caméra.
                self.signaler(f"camera_demande_refusee:{depuis(lecture.debut)}")
                self.minuterie.cancel()
                self.minuterie = self.lecture = None
                await self._terminer(evenement, "rejetee")
                return "indisponible", self._echec(cle, reponse, lecture.vues)
            parametres = session_agora(reponse)
            lecture.msgid = identifiant_demande(reponse)
            await self._terminer(evenement, "acceptee" if parametres else "incertaine")
            if not parametres:
                if reponse is not None:
                    self.signaler(f"camera_reponse_inexploitable:{depuis(lecture.debut)}")
                # Anycubic peut avoir démarré la vidéo avant une réponse perdue ou illisible.
                await self._fermer(lecture)
                return "indisponible", self._echec(cle, reponse, lecture.vues)
            self.signaler(f"camera_session_recue:{depuis(lecture.debut)}")
            if parametres["printer_uid"] is None:
                # Le lecteur retient alors la première vidéo publiée sur le canal, comme le client amont.
                self.signaler("camera_uid_imprimante_absent")
            self._guetter(lecture)
            self.dernier = (cle, True, True, lecture.vues)
            parametres["duree_s"] = max(1, math.ceil(lecture.expire - time.monotonic()))
            return "ouverte", parametres

    def _echec(self, cle, reponse, vues):
        # La demande n’est « ok » que si le Cloud l’a acceptée ; un refus ou une absence de réponse est un échec.
        demande = code_cloud(reponse) == 1
        self.dernier = (cle, demande, False, vues)
        return {"raison": raison_echec(reponse), "diagnostic": diagnostic_etapes(demande, False, vues)}

    async def maintenir(self, session, lecteur):
        async with self.verrou:
            lecture = self.lecture
            if not lecture or lecture.cle != (session, lecteur) or lecture.arret:
                return "fermee"
            maintenant = time.monotonic()
            if maintenant >= min(lecture.expire, lecture.fin_presence):
                return "fermee"
            lecture.fin_presence = min(maintenant + DUREE_PRESENCE, lecture.expire)
            self._planifier(lecture, lecture.fin_presence - maintenant)
            return "ouverte"

    async def fermer(self, session, lecteur):
        cle = (session, lecteur)
        async with self.verrou:
            self._oublier(cle)
            lecture = self.lecture
            if not lecture or lecture.cle != cle:
                return "fermee"
            if lecture.arret:
                return "arret_en_cours"
            return "fermee" if await self._fermer(lecture) else "arret_en_cours"

    async def _fermer(self, lecture, *, reprendre=True):
        if not lecture.arret:
            lecture.arret = True
            self._oublier(lecture.cle)
            lecture.evenement_arret = await self._commencer("fermer-camera")
        try:
            async with asyncio.timeout(10):
                reponse = await lecture.envoyer("fermer")
            confirme = code_cloud(reponse) == 1
        except Exception:
            confirme = False
        if not confirme and reprendre:
            self._planifier(lecture, DELAI_ARRET)
            return False
        if self.minuterie is not None and self.minuterie is not asyncio.current_task():
            self.minuterie.cancel()
        if self.guet is not None:
            self.guet.cancel()
        self.minuterie = self.guet = None
        self.lecture = None
        self.signaler("camera_fermeture_confirmee" if confirme else "camera_fermeture_incertaine")
        await self._terminer(lecture.evenement_arret, "acceptee" if confirme else "incertaine")
        return confirme

    async def fermer_courante(self):
        async with self.verrou:
            if self.lecture and not self.lecture.arret:
                await self._fermer(self.lecture)

    async def arreter(self):
        self.arret_service = True
        async with self.verrou:
            if self.lecture:
                await self._fermer(self.lecture, reprendre=False)
