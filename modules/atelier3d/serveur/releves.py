# SPDX-License-Identifier: GPL-3.0-or-later
"""Projection en lecture seule des rapports connus Châssis et ACE (protocole Cloud historique)."""
from collections import Counter
from datetime import datetime, timezone
import re

from ace_telemetry import ace2_pro_telemetry
from ventilation import libelles_modes, reglages_projet

VENTILATEURS = {
    "ventilateur_piece_pct": "fan_speed_pct",
    "ventilateur_auxiliaire_pct": "aux_fan_speed_pct",
    "ventilateur_caisson_pct": "box_fan_level",
}
VITESSES = {"vitesse_pct": ("print_speed_pct", 500), "mode_vitesse": ("print_speed_mode", 99)}

MODELES_KOBRA = {"kobra s1", "kobra s1 combo"}
MODELES_ACE = {"ace pro": "ACE Pro", "ace 2 pro": "ACE 2 Pro"}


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
    if not indexes and 0 < len(bruts) < 4:
        return None
    lignes = [(chiffre(slot.get("index")) if indexes else i, slot)
              for i, slot in enumerate(bruts) if isinstance(slot, dict)]
    compte = Counter(i for i, _ in lignes)
    return {i + 1: mesures_slot(slot, modele)
            for i, slot in lignes if i in range(4) and compte[i] == 1}


def couleur_rgb(composantes):
    if (isinstance(composantes, list) and len(composantes) in (3, 4)
            and all(type(v) is int and 0 <= v <= 255 for v in composantes)):
        return "#" + "".join(f"{v:02X}" for v in composantes[:3])
    return None


def mesures_slot(slot, modele):
    edition = chiffre(slot.get("edit_status"))
    if edition == 2:
        # Le firmware peut répéter les attributs de la bobine retirée.
        return {"occupation": "vide"}
    type_filament = slot.get("type")
    matiere = type_filament.strip() if isinstance(type_filament, str) else ""
    groupe = slot.get("color_group")
    couleurs = ([couleur_rgb(rgb) for rgb in groupe]
                if isinstance(groupe, list) and 1 <= len(groupe) <= 8 else [])
    if not couleurs or not all(couleurs):
        couleur = couleur_rgb(slot.get("color"))
        couleurs = [couleur] if couleur else None
    percent = ace2_pro_telemetry(slot)["percent"] if modele == "ACE 2 Pro" else None
    return {
        "occupation": "occupe" if edition in (0, 1) or chiffre(slot.get("status")) == 5 else None,
        "matiere": matiere if re.fullmatch(r"[A-Za-z0-9][A-Za-z0-9 +._/-]{0,31}", matiere) else None,
        "couleurs": couleurs,
        "quantite_pct": percent,
        "quantite_non_qualifiee": True if "consumables_percent" in slot and percent is None else None,
    }


class Releves:
    def __init__(self, horloge=date):
        self.horloge = horloge
        self.libelles_vitesse = {}
        self.projet_vitesse = None
        self.projet_vitesse_termine = None
        self.machine = {}
        self.numero_releve = 0
        self.ace = {}
        self.inventaire = "inventaire_inconnu"

    def noter(self, releve, source, instant, **mesures):
        for cle, valeur in mesures.items():
            if valeur is not None:
                releve[cle] = {"valeur": valeur, "source": source, "horodatage": instant}
                self.numero_releve += 1

    def noter_ventilation(self, data, source, instant):
        for mesure, cle in VENTILATEURS.items():
            valeur = data.get(cle)
            valeur = borne(chiffre(valeur) if isinstance(valeur, str) else valeur, 0, 100)
            avant = self.machine.get(mesure)
            if avant and source == "projet_cloud" and avant["source"] != "projet_cloud":
                continue
            if avant and source == "cloud_http" and avant["source"] == "cloud_mqtt":
                age = datetime.fromisoformat(instant) - datetime.fromisoformat(avant["horodatage"])
                if age.total_seconds() < 60:
                    continue
            self.noter(self.machine, source, instant, **{mesure: valeur})

    def noter_vitesse(self, data, source, instant):
        for mesure, (cle, maximum) in VITESSES.items():
            avant = self.machine.get(mesure)
            if source == "projet_cloud" and avant and avant["source"] == "cloud_mqtt":
                continue
            valeur = borne(chiffre(data.get(cle)), 0, maximum)
            self.noter(self.machine, source, instant, **{mesure: valeur})

    def selectionner_projet_vitesse(self, projet):
        if projet != self.projet_vitesse:
            for mesure in VITESSES:
                self.machine.pop(mesure, None)
            for mesure in VENTILATEURS:
                if self.machine.get(mesure, {}).get("source") == "projet_cloud":
                    self.machine.pop(mesure)
            self.libelles_vitesse = {}
            self.projet_vitesse = projet

    def temperatures(self, data, source, instant):
        self.noter(self.machine, source, instant,
                   buse_c=borne(data.get("curr_nozzle_temp"), -40, 500),
                   plateau_c=borne(data.get("curr_hotbed_temp"), -40, 200))

    def noter_ace(self, i, ligne, source, instant, firmware=None):
        box = self.ace.setdefault(i, {"numero": i + 1, "modele": None, "mesures": {}, "emplacements": {}})
        box["modele"] = modele_ace(ligne, firmware) or box["modele"]
        emplacements = slots(ligne, box["modele"])
        sechage = {0: "inactif", 1: "en_cours"}.get(chiffre(objet(ligne.get("drying_status")).get("status")))
        self.noter(box["mesures"], source, instant,
                   temperature_c=borne(ligne.get("temp"), -40, 150),
                   humidite_pct=borne(ligne.get("humidity"), 0, 100),
                   sechage=sechage)
        if emplacements is not None and (emplacements or ligne["slots"] == []):
            if ligne["slots"] == []:
                box["emplacements"].clear()
            for numero, valeurs in emplacements.items():
                # Une ligne peut décrire une autre bobine. Les autres emplacements gardent leur date.
                mesures = {}
                self.noter(mesures, source, instant, **valeurs)
                box["emplacements"][numero] = mesures
            self.noter(box["mesures"], source, instant, emplacements=len(box["emplacements"]))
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
        self.noter(self.machine, "cloud_http" if details else "cloud_catalogue", instant, statut=statut,
                   progression_pct=borne(chiffre(projet.get("progress")), 0, 100)
                   if statut in ("en_cours", "en_pause") else None)
        if etat == 1:
            self.temperatures(objet(details.get("parameter")), "cloud_http", instant)
        if etat == 1:
            self.noter_ventilation(objet(details.get("parameter")), "cloud_http", instant)
        if statut not in ("en_cours", "en_pause"):
            self.selectionner_projet_vitesse(None)
        elif projet:
            reference = chiffre(projet.get("id", projet.get("taskid")))
            actif = (reference and reference > 0 and reference != self.projet_vitesse_termine
                     and chiffre(projet.get("print_status")) not in (2, 3))
            self.selectionner_projet_vitesse(reference if actif else None)
            if actif:
                reglages = reglages_projet(projet)
                if "available_print_speed_modes" in reglages:
                    self.libelles_vitesse = libelles_modes(reglages["available_print_speed_modes"])
                self.noter_ventilation(reglages, "projet_cloud", instant)
                self.noter_vitesse(reglages, "projet_cloud", instant)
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
        if kind == "fan":
            self.noter_ventilation(data, "cloud_mqtt", instant)
        if kind == "print" and self.projet_vitesse is not None and chiffre(data.get("taskid")) == self.projet_vitesse:
            if (action, state) in (("start", "finished"), ("start", "stoped"), ("stop", "stoped")):
                self.projet_vitesse_termine = self.projet_vitesse
                self.selectionner_projet_vitesse(None)
            elif action == "update" or impression:
                reglages = reglages_projet(data)
                self.noter_ventilation(reglages, "cloud_mqtt", instant)
                self.noter_vitesse(reglages, "cloud_mqtt", instant)
        if kind == "multiColorBox":
            if action == "autoUpdateInfo" and state == "done":
                lignes = data
            elif action in ("getInfo", "refresh", "setInfo", "autoUpdateDryStatus") and state == "success":
                lignes = data.get("multi_color_box")
            else:
                return
            for i, ligne in (boitiers(lignes) or {}).items():
                self.noter_ace(i, ligne, "cloud_mqtt", instant)

    def public(self):
        machine = self.machine.copy()
        mode = machine.get("mode_vitesse")
        if mode and (libelle := self.libelles_vitesse.get(mode["valeur"])):
            machine["mode_vitesse_libelle"] = {**mode, "valeur": libelle}
        boitiers_ace = [
            {**box, "emplacements": [{"numero": numero, "mesures": mesures}
                                     for numero, mesures in sorted(box["emplacements"].items())]}
            for _, box in sorted(self.ace.items())
        ]
        return {
            "machine": machine,
            "ace": {"etat": self.inventaire, "boitiers": boitiers_ace},
        }
