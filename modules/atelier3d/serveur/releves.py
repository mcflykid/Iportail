# SPDX-License-Identifier: GPL-3.0-or-later
"""Projection en lecture seule des rapports connus Châssis et ACE (protocole Cloud historique)."""
import json
from collections import Counter
from datetime import datetime, timezone

from ace_telemetry import ace2_pro_telemetry

MODELES_KOBRA = {"kobra s1", "kobra s1 combo"}
MODELES_ACE = {"ace pro": "ACE Pro", "ace 2 pro": "ACE 2 Pro"}
MESURES_IMPRESSION = ("temps_restant_min", "couche_actuelle", "couches_total")


def objet(valeur):
    return valeur if isinstance(valeur, dict) else {}


def date():
    return datetime.now(timezone.utc).isoformat(timespec="milliseconds").replace("+00:00", "Z")


def borne(valeur, minimum, maximum):
    return valeur if type(valeur) in (int, float) and minimum <= valeur <= maximum else None


def chiffre(valeur):
    if isinstance(valeur, str) and valeur.isascii() and valeur.isdecimal() and len(valeur) <= 9:
        return int(valeur)
    return valeur if type(valeur) is int else None


def boitiers(lignes):
    if isinstance(lignes, dict):
        lignes = [lignes]
    if not isinstance(lignes, list):
        return None
    resultats = [(chiffre(ligne.get("id")), ligne) for ligne in lignes[:16] if isinstance(ligne, dict)]
    compte = Counter(identifiant for identifiant, _ in resultats)
    return {i: ligne for i, ligne in resultats if i in range(4) and compte[i] == 1}


def modele_ace(ligne, modele_firmware):
    if chiffre(ligne.get("model_id")) == 40002:
        return "ACE 2 Pro"
    for valeur in (modele_firmware, ligne.get("model"), ligne.get("name")):
        if isinstance(valeur, str):
            nom = MODELES_ACE.get(valeur.strip().casefold().removeprefix("anycubic "))
            if nom:
                return nom
    return None


def slots(ligne, modele):
    bruts = ligne.get("slots")
    if not isinstance(bruts, list) or len(bruts) > 4:
        return None
    indexes = any("index" in objet(slot) for slot in bruts)
    lignes = [(chiffre(slot.get("index")) if indexes else i, slot)
              for i, slot in enumerate(bruts) if isinstance(slot, dict)]
    compte = Counter(i for i, _ in lignes)
    return [{
        "numero": i + 1,
        "quantite_pct": ace2_pro_telemetry(slot)["percent"] if modele == "ACE 2 Pro" else None,
    } for i, slot in lignes if i in range(4) and compte[i] == 1]


class Releves:
    def __init__(self, horloge=date):
        self.horloge = horloge
        self.machine = {}
        self.ace = {}
        self.inventaire = "inventaire_inconnu"
        self.tache = None
        self.tache_terminee = None

    @staticmethod
    def noter(releve, source, instant, **mesures):
        for cle, valeur in mesures.items():
            if valeur is not None:
                releve[cle] = {"valeur": valeur, "source": source, "horodatage": instant}

    def temperatures(self, data, source, instant):
        self.noter(self.machine, source, instant,
                   buse_c=borne(data.get("curr_nozzle_temp"), -40, 500),
                   plateau_c=borne(data.get("curr_hotbed_temp"), -40, 200))

    def effacer_impression(self):
        self.tache = None
        for cle in MESURES_IMPRESSION:
            self.machine.pop(cle, None)

    def noter_impression(self, data, couches, source, instant):
        valeurs = {
            "temps_restant_min": borne(chiffre(data.get("remain_time")), 0, 100_000),
            "couche_actuelle": borne(chiffre(couches.get("curr_layer")), 0, 1_000_000),
            "couches_total": borne(chiffre(couches.get("total_layers")), 1, 1_000_000),
        }
        for cle in valeurs:
            avant = self.machine.get(cle)
            if avant and source == "cloud_http" and avant["source"] == "cloud_mqtt":
                age = datetime.fromisoformat(instant) - datetime.fromisoformat(avant["horodatage"])
                if age.total_seconds() < 60:
                    valeurs[cle] = None

        couche = valeurs["couche_actuelle"]
        total = valeurs["couches_total"]
        couche_connue = self.machine.get("couche_actuelle", {}).get("valeur", 0)
        total_connu = self.machine.get("couches_total", {}).get("valeur", 1_000_000)
        if couche is not None and couche > (total if total is not None else total_connu):
            valeurs["couche_actuelle"] = None
        if total is not None and total < (couche if valeurs["couche_actuelle"] is not None else couche_connue):
            valeurs["couches_total"] = None
        self.noter(self.machine, source, instant, **valeurs)

    def impression_cloud(self, projet, instant):
        # Le champ taskid de MQTT désigne l'identifiant du projet HTTP.
        identifiant = chiffre(projet.get("id", projet.get("taskid")))
        tache = identifiant if identifiant and identifiant > 0 else None
        if tache is None or tache != self.tache:
            self.effacer_impression()
        if tache is not None and tache == self.tache_terminee:
            return
        self.tache = tache
        reglages = projet.get("settings")
        # Selon le rapport HTTP, les réglages sont un objet ou une chaîne JSON.
        if isinstance(reglages, str) and len(reglages) <= 64 * 1024:
            try:
                reglages = json.loads(reglages)
            except (ValueError, RecursionError):
                reglages = None
        self.noter_impression(projet, objet(reglages), "cloud_http", instant)

    def noter_ace(self, i, ligne, source, instant, firmware=None):
        box = self.ace.setdefault(i, {"modele": None, "mesures": {}})
        box["modele"] = modele_ace(ligne, firmware) or box["modele"]
        self.noter(box["mesures"], source, instant,
                   temperature_c=borne(ligne.get("temp"), -40, 150),
                   humidite_pct=borne(ligne.get("humidity"), 0, 100),
                   emplacements=slots(ligne, box["modele"]))
        self.inventaire = "ace_identifie"

    def cloud(self, entree, details):
        instant = self.horloge()
        etat = chiffre(details.get("device_status", entree.get("device_status")))
        imprime = chiffre(details.get("is_printing", entree.get("is_printing")))
        projet = objet(details.get("project"))
        statut = {1: "au_repos", 2: "en_cours"}.get(imprime) if etat == 1 else (
            "hors_ligne" if etat == 0 else None)
        if statut == "en_cours" and chiffre(projet.get("pause")) == 1:
            statut = "en_pause"
        if not statut:
            self.machine.pop("statut", None)
        if statut not in ("en_cours", "en_pause"):
            self.machine.pop("progression_pct", None)
            self.effacer_impression()
        elif details:
            self.impression_cloud(projet, instant)
        self.noter(self.machine, "cloud_http" if details else "cloud_catalogue", instant, statut=statut,
                   progression_pct=borne(chiffre(projet.get("progress")), 0, 100)
                   if statut in ("en_cours", "en_pause") else None)
        if etat == 1:
            self.temperatures(objet(details.get("parameter")), "cloud_http", instant)
        brut = details.get("multi_color_box")
        inventaire = boitiers(brut)
        if brut == []:
            self.inventaire = "kobra_sans_ace"
            self.ace.clear()
        elif inventaire:
            self.ace = {i: box for i, box in self.ace.items() if i in inventaire}
            versions = details.get("multi_color_box_version")
            versions = versions if isinstance(versions, list) else [versions]
            noms = {chiffre(objet(r).get("box_id")): objet(r).get("box_name") for r in versions[:16]}
            for i, ligne in inventaire.items():
                # Hors ligne, le détail peut encore contenir des mesures sans date.
                courant = ligne if etat == 1 else {k: ligne.get(k) for k in ("model", "name", "model_id")}
                self.noter_ace(i, courant, "cloud_http", instant, noms.get(i))
        elif inventaire is not None:
            self.inventaire = "inventaire_invalide"
            self.ace.clear()

    def mqtt(self, rapport):
        data = rapport.get("data")
        if rapport.get("code") not in (None, 0, 200) or not isinstance(data, dict):
            return
        kind, action, state = (rapport.get(k) for k in ("type", "action", "state"))
        instant = self.horloge()
        impression = kind == "print" and action in ("update", "start") and state == "updated"
        if kind in ("tempature", "fan") or impression:
            self.temperatures(data, "cloud_mqtt", instant)
        if impression:
            self.noter(self.machine, "cloud_mqtt", instant,
                       progression_pct=borne(chiffre(data.get("progress")), 0, 100))
        if kind == "print" and self.tache is not None and chiffre(data.get("taskid")) == self.tache:
            if (action, state) in (("start", "finished"), ("start", "stoped"), ("stop", "stoped")):
                self.tache_terminee = self.tache
                self.effacer_impression()
            elif impression or (action, state) == ("start", "printing"):
                self.noter_impression(data, data, "cloud_mqtt", instant)
        if kind == "multiColorBox":
            if action == "autoUpdateInfo" and state == "done":
                lignes = data
            elif action in ("getInfo", "autoUpdateDryStatus") and state == "success":
                lignes = data.get("multi_color_box")
            else:
                return
            for i, ligne in (boitiers(lignes) or {}).items():
                self.noter_ace(i, ligne, "cloud_mqtt", instant)

    def public(self):
        return {
            "machine": self.machine,
            "ace": {"etat": self.inventaire, "boitiers": [self.ace[i] for i in sorted(self.ace)]},
        }
