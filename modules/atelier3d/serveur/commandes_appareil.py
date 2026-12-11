"""Axes Kobra S1. Un accusé Cloud ne référence jamais un axe."""
import asyncio
import hashlib
import json
import math
import secrets
import time

from anycubic.http_transport import AnycubicRateLimited
from anycubic_cloud_api.const.mqtt import MQTT_TOPIC_PREFIX
from fichiers_imprimante import identifiant_rapport
from prevol_machine import alimentation_au_repos, mise_a_jour, verifier_machine_au_repos
from releves import MODELES_KOBRA, chiffre, objet

AXES = {"x": 1, "y": 2, "z": 3, "xy": 4, "xyz": 5}
PAS = (1, 15, 50)
COURSE_MM = 250


def route_rapport(sujet, modele, cle):
    segments = sujet.split("/") if isinstance(sujet, str) else []
    if (len(segments) < 9 or "/".join(segments[:3]) != MQTT_TOPIC_PREFIX or segments[3] != "printer"
            or segments[4] not in ("app", "public") or segments[5:7] != [str(modele), cle]):
        return None
    return segments[4], "/".join(segments[7:])


def modele_qualifie(cible, detail):
    return (str(cible.get("model", "")).casefold().strip().removeprefix("anycubic ") in MODELES_KOBRA
            and objet(detail.get("fw_version")).get("firmware_version") in ("2.7.2.7", "V2.7.2.7"))


def qualifies(cible, detail):
    fonctions = detail.get("type_function_ids")
    return modele_qualifie(cible, detail) and isinstance(fonctions, list) and 67 in fonctions


class Axes:
    def __init__(self):
        self.cle = secrets.token_bytes(32)
        self.debut = None
        self.references = set()
        self.position = {}
        self.releve = None
        self.attente = None
        self.message = None
        self.precoces = {}
        self.resultat = None
        self.revision = 0

    def deconnecter(self):
        self.references.clear()
        self.position.clear()
        self.precoces.clear()
        self.message = None
        self.revision += 1
        if self.attente:
            self.resultat = "incertain"

    def commencer(self, action, choix):
        self.debut = time.monotonic()
        self.attente = (action, choix)
        self.message = None
        self.precoces.clear()
        self.position.clear()
        self.revision += 1
        if action != "deplacer":
            self.references.clear()
        self.resultat = "attente"

    def accuser(self, message):
        self.message = identifiant_rapport(message)
        if self.resultat == "incertain":
            self.message = None
            return
        if self.message in self.precoces:
            self.terminer(self.precoces[self.message])
        self.precoces.clear()

    def terminer(self, etat):
        if etat == "done" and self.attente[0] == "origine":
            self.references.update(self.attente[1]["axe"])
        if etat != "done":
            self.references.clear()
        self.resultat = "observe" if etat == "done" else "echec"
        self.attente = None
        self.revision += 1

    def verifier_delai(self, instant):
        if self.attente and self.resultat == "attente" and instant - self.debut > 90:
            self.deconnecter()

    def observer(self, rapport, instant):
        self.verifier_delai(instant)
        if (not self.attente and rapport.get("type") == "status"
                and rapport.get("action") == "workReport" and rapport.get("state") == "busy"):
            self.deconnecter()
        if (self.resultat == "incertain" and rapport.get("type") == "status"
                and rapport.get("action") == "workReport" and rapport.get("state") == "free"):
            self.attente = None
            self.references.clear()
            self.position.clear()
            self.resultat = "repos_retabli"
            self.revision += 1
        if rapport.get("type") != "axis" or self.resultat == "incertain":
            return
        action, etat = rapport.get("action"), rapport.get("state")
        if "code" in rapport and chiffre(rapport["code"]) not in (0, 200) and etat != "failed":
            return
        if action == "query" and etat == "done" and not self.attente:
            coords = objet(objet(rapport.get("data")).get("coordinates"))
            self.position = {axe: v for axe, v in coords.items() if axe in ("x", "y", "z")
                             and type(v) in (float, int) and 0 <= v <= COURSE_MM and math.isfinite(v)}
            self.releve = instant
            return
        if action not in ("turnOff", "move"):
            return
        self.position.clear()
        if action == "turnOff":
            self.references.clear()
            if self.attente and self.attente[0] != "liberer-moteurs":
                self.deconnecter()
                return
        if not self.attente:
            self.references.clear()
            self.revision += 1
            return
        attendu = "turnOff" if self.attente[0] == "liberer-moteurs" else "move"
        msg = identifiant_rapport(rapport.get("msgid"))
        if action != attendu or not msg or etat not in ("done", "failed"):
            return
        if msg == self.message:
            self.terminer(etat)
        elif self.message is None and len(self.precoces) < 8:
            self.precoces[msg] = etat

    def coordonnees(self, instant):
        return dict(self.position) if self.releve is not None and 0 <= instant - self.releve < 15 else {}


def ordre_axes(cible, detail, axes, action, choix, instant):
    verifier_machine_au_repos(cible, detail)
    versions = detail.get("multi_color_box_version") or []
    if not isinstance(versions, list):
        versions = [versions]
    boitiers = detail.get("multi_color_box") or []
    if not isinstance(boitiers, list):
        boitiers = [boitiers]
    if (len(boitiers) > 4 or any(not isinstance(boite, dict) or not alimentation_au_repos(boite) for boite in boitiers)
            or not qualifies(cible, detail) or axes.attente or not isinstance(choix, dict)
            or any(mise_a_jour(v) for v in versions)):
        raise ValueError("Commande indisponible")
    axe = choix.get("axe")
    ordre, data = 201, {}
    if action == "origine" and set(choix) == {"axe"} and axe in ("xy", "z", "xyz"):
        data = {"axis": AXES[axe], "move_type": 2, "distance": 0}
    elif action == "liberer-moteurs" and not choix:
        ordre = 1213
    elif action == "deplacer" and set(choix) == {"axe", "pas", "sens"} and axe in ("x", "y", "z"):
        sens, pas = choix["sens"], choix["pas"]
        position = axes.coordonnees(instant).get(axe)
        if (type(sens) is not int or sens not in (-1, 1) or type(pas) is not int or pas not in PAS
                or axe not in axes.references or position is None or not 0 <= position + sens * pas <= COURSE_MM):
            raise ValueError("Course non confirmée")
        data = {"axis": AXES[axe], "move_type": int(sens > 0), "distance": pas}
    else:
        raise ValueError("Paramètres inconnus")
    return {"order_id": ordre, "printer_id": chiffre(cible["id"]), "project_id": 0, "data": data}


class ConsultationIA:
    def __init__(self):
        self.demande = self.releve = self.valeurs = None
        self.acceptee = False

    def commencer(self, instant):
        self.demande = instant
        self.acceptee = False
        self.valeurs = None

    def observer(self, rapport, instant):
        if (self.valeurs is not None or self.demande is None or not 0 <= instant - self.demande <= 30
                or (rapport.get("type"), rapport.get("action"), rapport.get("state")) != ("aiSettings", "query", "done")):
            return
        champs = objet(objet(rapport.get("data")).get("ai_settings"))
        etat, niveaux, reactions = (champs.get(k) for k in ("status", "sensitivity_level", "notice_type"))
        if (type(etat) is not int or not 0 <= etat <= 255 or not isinstance(niveaux, list)
                or len(niveaux) < 2 or any(type(n) is not int or n not in (0, 1, 2) for n in niveaux[:2])):
            return
        reaction = reactions[1] if isinstance(reactions, list) and len(reactions) > 1 else None
        self.valeurs = {"amas": {"active": bool(etat & 1), "sensibilite": niveaux[1],
                                 "reaction": {1: "pause", 2: "notifier"}.get(reaction) if type(reaction) is int else None},
                        "objets": {"active": bool(etat & 2), "sensibilite": niveaux[0]}}
        self.releve = instant

    def lire(self, instant):
        return self.valeurs if self.acceptee and self.releve is not None and 0 <= instant - self.releve < 150 else None


class SuiviAppareil:
    async def consulter_ia(self, reference):
        from pilotage import transmettre_lecture_ia

        async with self.lock:
            def disponible():
                return (reference == self.selection and self.ia_qualifiee and self.axes_disponibles()
                        and self.cible_en_ligne() is not None)
            if not disponible():
                return False
            ia, instant = self.ia, time.monotonic()
            if ia.lire(instant):
                return True
            if ia.demande is not None and instant - ia.demande <= 30:
                return ia.acceptee
            try:
                async with asyncio.timeout(12):
                    await self.client._cloud_request_budget.acquire()
                    if self.ia is not ia or not disponible():
                        return False
                    ia.commencer(time.monotonic())
                    rep = objet(await transmettre_lecture_ia(self.entetes_pilotage(), self.cible[0]))
                    ia.acceptee = type(rep.get("code")) is int and rep["code"] == 1
                    return ia.acceptee and self.ia is ia
            except AnycubicRateLimited as erreur:
                self.client._cloud_request_budget.defer(erreur.retry_after)
            except (TimeoutError, OSError, ValueError):
                pass
            return False

    def axes_disponibles(self):
        self.axes.verifier_delai(time.monotonic())
        return (self.mqtt_etat == "mqtt_connecte" and self.lancement_disponible()
                and not self.versions.mise_a_jour_en_cours())

    async def prevol_axes(self, action, choix):
        if not self.axes_disponibles():
            raise ValueError("Machine indisponible")
        contexte = (self.cible, self.selection, self.client.revision, self.axes.revision)
        async with asyncio.timeout(23):
            cible, detail = await self.lire_machine_pour_prevol(self.cible[0])
        if (contexte != (self.cible, self.selection, self.client.revision, self.axes.revision)
                or not self.axes_disponibles() or cible.get("key") != self.cible[1]):
            raise ValueError("Machine modifiée")
        ordre = ordre_axes(cible, detail, self.axes, action, choix, time.monotonic())
        position = self.axes.position.get(choix.get("axe")) if action == "deplacer" else None
        contenu = json.dumps([contexte, ordre, position], sort_keys=True).encode()
        preuve = hashlib.blake2s(contenu, key=self.axes.cle, digest_size=16).hexdigest()
        return ordre, preuve

    async def preparer_axes(self, action, choix):
        async with self.lock:
            try:
                _, preuve = await self.prevol_axes(action, choix)
                return {"imprimante": self.selection, "preuve": preuve}
            except (ValueError, TimeoutError, AnycubicRateLimited):
                return {}

    async def executer_axes(self, requete):
        from pilotage import transmettre_axes

        async with self.lock:
            if (set(requete) != {"action", "choix", "expireA", "preuve", "imprimante"}
                    or requete["imprimante"] != self.selection or type(requete["expireA"]) is not int
                    or not 0 < requete["expireA"] - time.time() * 1000 <= 60000):
                return "rejetee"
            action, choix = requete["action"], requete["choix"]
            try:
                ordre, preuve = await self.prevol_axes(action, choix)
                if preuve != requete["preuve"]:
                    return "rejetee"
                instant = time.monotonic()
                axes, revision = self.axes, self.axes.revision
                position = axes.coordonnees(instant)
                async with asyncio.timeout(5):
                    await self.client._cloud_request_budget.acquire()
                if (not self.axes_disponibles() or self.axes is not axes or axes.revision != revision
                        or (action == "deplacer" and axes.coordonnees(time.monotonic()) != position)
                        or time.monotonic() - instant > 5 or time.time() * 1000 >= requete["expireA"]):
                    return "rejetee"
            except (TimeoutError, AnycubicRateLimited, ValueError):
                return "rejetee"
            axes.commencer(action, choix)
            try:
                rep = objet(await transmettre_axes(self.entetes_pilotage(), ordre))
                msg = identifiant_rapport(objet(rep.get("data")).get("msgid"))
                if type(rep.get("code")) is int and rep["code"] == 1 and msg:
                    axes.accuser(msg)
                    return "acceptee"
                if type(rep.get("code")) is int and rep["code"] != 1:
                    axes.terminer("failed")
                    return "rejetee"
            except AnycubicRateLimited as erreur:
                self.client._cloud_request_budget.defer(erreur.retry_after)
            except Exception:
                pass
            axes.resultat = "incertain"
            return "incertaine"
