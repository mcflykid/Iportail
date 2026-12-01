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


def identifiant_agora(valeur):
    if isinstance(valeur, str) and re.fullmatch(r"[0-9]{1,10}", valeur):
        valeur = int(valeur)
    return valeur if type(valeur) is int and 0 < valeur <= 0xFFFFFFFF else None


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


class CameraAgora:
    def __init__(self, journal):
        self.journal = journal
        self.verrou = asyncio.Lock()
        self.lecture = None
        self.minuterie = None
        self.derniere_ouverture = float("-inf")
        self.departs = {}
        self.arret_service = False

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
            self.derniere_ouverture = maintenant
            self._planifier(lecture, bail)
            reponse = None
            try:
                async with asyncio.timeout(12):
                    reponse = await envoyer("ouvrir")
            except Exception:
                pass
            code = code_cloud(reponse)
            if code is not None and code != 1:
                # Un refus explicite n’a pas activé la caméra.
                self.minuterie.cancel()
                self.minuterie = self.lecture = None
                await self._terminer(evenement, "rejetee")
                return "indisponible", None
            parametres = session_agora(reponse)
            await self._terminer(evenement, "acceptee" if parametres else "incertaine")
            if not parametres:
                # Anycubic peut avoir démarré la vidéo avant une réponse perdue ou illisible.
                await self._fermer(lecture)
                return "indisponible", None
            parametres["duree_s"] = max(1, math.ceil(lecture.expire - time.monotonic()))
            return "ouverte", parametres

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
        self.minuterie = None
        self.lecture = None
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
