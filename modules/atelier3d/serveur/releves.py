# SPDX-License-Identifier: GPL-3.0-or-later
"""Projection en lecture seule des rapports connus Châssis et ACE (protocole Cloud historique)."""
from collections import Counter
from datetime import datetime, timedelta, timezone
import re

from ace_telemetry import ace2_pro_telemetry
from alertes_thermiques import AlertesThermiques
from apercu_impression import url_apercu
from consignes import CANAL_ECLAIRAGE, limites_eclairage, limites_impression, limites_repos, limites_ventilation
from etat_impression import PHASES_ACTIVES, TERMINAUX, EtatImpression, identifiant_tache
from fiches_filament import SKU, rapprochement
from thermique import TemperaturesRecentes
from ventilation import libelles_modes, reglages_projet

VENTILATEURS = {
    "ventilateur_piece_pct": "fan_speed_pct",
    "ventilateur_auxiliaire_pct": "aux_fan_speed_pct",
    "ventilateur_caisson_pct": "box_fan_level",
}
VITESSES = {"vitesse_pct": ("print_speed_pct", 500), "mode_vitesse": ("print_speed_mode", 99)}

CODES_IGNORES = {10347, 10348, 10349, 10502, 11401, 11402}

MODELES_KOBRA = {"kobra s1", "kobra s1 combo"}
MODELES_ACE = {"ace pro": "ACE Pro", "ace 2 pro": "ACE 2 Pro"}
MESURES_IMPRESSION = ("temps_restant_min", "couche_actuelle", "couches_total", "fichier_actif",
                      "temps_ecoule_min", "fin_estimee")
ESTIMATION_SUSPENDUE = {"pause_en_cours", "en_pause", "arret_en_cours"}


def objet(valeur):
    return valeur if isinstance(valeur, dict) else {}


def date():
    return datetime.now(timezone.utc).isoformat(timespec="milliseconds").replace("+00:00", "Z")


def releve_mqtt_frais(releve, instant):
    return (releve and releve["source"] == "cloud_mqtt"
            and datetime.fromisoformat(instant) - datetime.fromisoformat(releve["horodatage"]) < timedelta(seconds=60))


def borne(valeur, minimum, maximum):
    return valeur if type(valeur) in (int, float) and minimum <= valeur <= maximum else None


def chiffre(valeur):
    if isinstance(valeur, str) and valeur.isascii() and valeur.isdecimal() and len(valeur) <= 9:
        return int(valeur)
    return valeur if type(valeur) is int else None


def etat_relais(boite):
    return {0: False, 1: True}.get(chiffre(boite.get("auto_feed")))


def emplacement_charge(boite):
    brut = boite.get("loaded_slot")
    position = -1 if brut == "-1" else chiffre(brut)
    return position + 1 if position is not None and -1 <= position <= 3 else None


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
    sku = slot.get("sku")
    charge = chiffre(slot.get("status")) == 5
    percent = ace2_pro_telemetry(slot)["percent"] if modele == "ACE 2 Pro" else None
    return {
        "occupation": "occupe" if edition in (0, 1) or charge else None,
        "rfid": edition == 0 if charge and edition in (0, 1) else None,
        "sku": sku if charge and edition == 0 and isinstance(sku, str) and SKU.fullmatch(sku) else None,
        "matiere": matiere if re.fullmatch(r"[A-Za-z0-9][A-Za-z0-9 +._/-]{0,31}", matiere) else None,
        "couleurs": couleurs,
        "quantite_pct": percent,
        "quantite_non_qualifiee": True if "consumables_percent" in slot and percent is None else None,
    }


class Releves:
    def __init__(self, horloge=date):
        self.horloge = horloge
        self.etat_impression = EtatImpression()
        self.thermique = TemperaturesRecentes()
        self.alertes_thermiques = AlertesThermiques()
        self.libelles_vitesse = {}
        self.machine = {}
        self.numero_releve = 0
        self.ace = {}
        self.charges_mqtt = set()
        self.inventaire = "inventaire_inconnu"
        self.tache = None
        self.tache_terminee = None
        self.chronologie_impression = []
        self.apercu_impression = None
        self.tache_apercu = None
        self.gcode_apercu = None
        self.source_apercu = None
        self.chemin_apercu = None
        self.limites_chauffe = {"repos": {}, "impression": {}}
        self.projet_consignes = {}

    def noter(self, releve, source, instant, **mesures):
        for cle, valeur in mesures.items():
            if valeur is not None:
                releve[cle] = {"valeur": valeur, "source": source, "horodatage": instant}
                self.numero_releve += 1

    def impression_terminee(self):
        return self.machine.get("statut", {}).get("valeur") in TERMINAUX

    def noter_ventilation(self, data, source, instant):
        for mesure, cle in VENTILATEURS.items():
            valeur = data.get(cle)
            valeur = borne(chiffre(valeur) if isinstance(valeur, str) else valeur, 0, 100)
            avant = self.machine.get(mesure)
            if avant and source == "projet_cloud" and avant["source"] != "projet_cloud":
                continue
            if source == "cloud_http" and releve_mqtt_frais(avant, instant):
                continue
            self.noter(self.machine, source, instant, **{mesure: valeur})

    def noter_vitesse(self, data, source, instant):
        for mesure, (cle, maximum) in VITESSES.items():
            avant = self.machine.get(mesure)
            if source == "projet_cloud" and avant and avant["source"] == "cloud_mqtt":
                continue
            valeur = borne(chiffre(data.get(cle)), 0, maximum)
            self.noter(self.machine, source, instant, **{mesure: valeur})

    def temperatures(self, data, source, instant):
        mesures = {
            "buse_c": borne(data.get("curr_nozzle_temp"), -40, 500),
            "plateau_c": borne(data.get("curr_hotbed_temp"), -40, 200),
            "consigne_buse_c": borne(data.get("target_nozzle_temp"), 0, 500),
            "consigne_plateau_c": borne(data.get("target_hotbed_temp"), 0, 200),
        }
        self.noter(self.machine, source, instant, **mesures)
        self.thermique.ajouter(instant, mesures)
        self.alertes_thermiques.observer(data, source, instant)

    def effacer_impression(self):
        self.tache = None
        self.charges_mqtt.clear()
        self.chronologie_impression.clear()
        self.apercu_impression = None
        self.tache_apercu = None
        self.gcode_apercu = None
        self.source_apercu = None
        self.chemin_apercu = None
        if self.machine.get("erreur_machine", {}).get("valeur", {}).get("tache"):
            self.machine.pop("erreur_machine", None)
        for cle in (*MESURES_IMPRESSION, *VITESSES):
            self.machine.pop(cle, None)
        for cle in VENTILATEURS:
            if self.machine.get(cle, {}).get("source") == "projet_cloud":
                self.machine.pop(cle)
        self.libelles_vitesse = {}

    def noter_phase_impression(self, phase, instant, source):
        if self.tache is not None and phase in ESTIMATION_SUSPENDUE:
            self.machine.pop("fin_estimee", None)
        dernier = self.chronologie_impression[-1] if self.chronologie_impression else None
        if (self.tache is None or phase not in PHASES_ACTIVES | {"en_pause"} or
                (dernier and (dernier["valeur"] == phase or dernier["horodatage"] > instant))):
            return
        self.chronologie_impression.append({"valeur": phase, "source": source, "horodatage": instant})
        del self.chronologie_impression[:-12]

    def noter_impression(self, data, couches, source, instant):
        valeurs = {
            "temps_restant_min": borne(chiffre(data.get("remain_time")), 0, 100_000),
            "temps_ecoule_min": borne(chiffre(data.get("print_time")), 0, 100_000) if self.tache else None,
            "couche_actuelle": borne(chiffre(couches.get("curr_layer")), 0, 1_000_000),
            "couches_total": borne(chiffre(couches.get("total_layers")), 1, 1_000_000),
        }
        for cle in valeurs:
            avant = self.machine.get(cle)
            if source == "cloud_http" and releve_mqtt_frais(avant, instant):
                valeurs[cle] = None

        couche = valeurs["couche_actuelle"]
        total = valeurs["couches_total"]
        couche_connue = self.machine.get("couche_actuelle", {}).get("valeur", 0)
        total_connu = self.machine.get("couches_total", {}).get("valeur", 1_000_000)
        if couche is not None and couche > (total if total is not None else total_connu):
            valeurs["couche_actuelle"] = None
        if total is not None and total < (couche if valeurs["couche_actuelle"] is not None else couche_connue):
            valeurs["couches_total"] = None
        restant = valeurs["temps_restant_min"]
        if self.tache and restant is not None and self.machine.get("statut", {}).get("valeur") not in ESTIMATION_SUSPENDUE:
            fin = datetime.fromisoformat(instant) + timedelta(minutes=restant)
            valeurs["fin_estimee"] = fin.isoformat(timespec="seconds").replace("+00:00", "Z")
        self.noter(self.machine, source, instant, **valeurs)

    def impression_cloud(self, projet, instant):
        # Le champ taskid de MQTT désigne l'identifiant du projet HTTP.
        identifiant = chiffre(projet.get("id", projet.get("taskid")))
        tache = identifiant if identifiant and identifiant > 0 else None
        if tache is None or tache != self.tache:
            self.effacer_impression()
        if tache is not None and tache == self.tache_terminee:
            return
        if chiffre(projet.get("print_status")) in (2, 3):
            self.tache_terminee = tache
            self.effacer_impression()
            return
        self.tache = tache
        reglages = reglages_projet(projet)
        self.noter_impression(projet, reglages, "cloud_http", instant)
        if tache is not None:
            nom = next((v.strip()[:300] for cle in ("gcode_name", "task_name", "model")
                        if isinstance(v := projet.get(cle), str) and v.strip()), None)
            if nom:
                self.noter(self.machine, "cloud_http", instant, fichier_actif=nom)
            self.apercu_impression = url_apercu(projet) or self.apercu_impression
            if (taskid := chiffre(projet.get("taskid"))) and taskid > 0:
                self.tache_apercu = taskid
            if "gcode_id" in projet:
                self.gcode_apercu = identifiant_tache(projet["gcode_id"])
            if isinstance(source := projet.get("source"), str):
                source = {"local": "interne", "udisk": "usb", "usb": "usb"}.get(source)
                if source != self.source_apercu:
                    self.source_apercu = source
                    self.chemin_apercu = None
            if self.chemin_apercu is None:
                self.noter_chemin_apercu(projet.get("gcode_name"))
            if "available_print_speed_modes" in reglages:
                self.libelles_vitesse = libelles_modes(reglages["available_print_speed_modes"])
            self.noter_ventilation(reglages, "projet_cloud", instant)
            self.noter_vitesse(reglages, "projet_cloud", instant)

    def noter_chemin_apercu(self, nom):
        if self.source_apercu:
            # La validation du stockage dépend elle-même des relevés pour le pilotage.
            from fichiers_imprimante import chemin_apercu

            if chemin := chemin_apercu(nom):
                self.chemin_apercu = chemin

    def observer_erreur(self, rapport):
        code = chiffre(rapport.get("code"))
        if code is None or not 10000 <= code <= 19999 or code in CODES_IGNORES:
            return
        reference = chiffre(objet(rapport.get("data")).get("taskid"))
        if reference and reference > 0 and reference != self.tache:
            return  # Un ancien rapport ne doit pas recouvrir l’erreur de la tâche actuelle.
        valeur = {"code": code, "tache": reference is not None and reference == self.tache}
        if self.machine.get("erreur_machine", {}).get("valeur") != valeur:
            self.noter(self.machine, "cloud_mqtt", self.horloge(), erreur_machine=valeur)

    def noter_ace(self, i, ligne, source, instant, firmware=None):
        box = self.ace.setdefault(i, {"numero": i + 1, "modele": None, "mesures": {}, "emplacements": {}})
        box["modele"] = modele_ace(ligne, firmware) or box["modele"]
        emplacements = slots(ligne, box["modele"])
        sechage = {0: "inactif", 1: "en_cours"}.get(chiffre(objet(ligne.get("drying_status")).get("status")))
        relais = etat_relais(ligne)
        if relais is None and (source == "cloud_http" or "auto_feed" in ligne):
            box["mesures"].pop("relais", None)
        charge = emplacement_charge(ligne)
        if source == "cloud_mqtt" and charge is not None and self.tache is not None:
            self.charges_mqtt.add(i)
        elif (source == "cloud_http" and charge == 0 and i in self.charges_mqtt
              and releve_mqtt_frais(box["mesures"].get("emplacement_charge"), instant)):
            # Un détail HTTP retardé peut annoncer -1 après réception de la case engagée.
            charge = None
        self.noter(box["mesures"], source, instant,
                   temperature_c=borne(ligne.get("temp"), -40, 150),
                   humidite_pct=borne(ligne.get("humidity"), 0, 100),
                   sechage=sechage, emplacement_charge=charge, relais=relais)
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

    def noter_eclairage(self, data, instant):
        """État de l’éclairage confirmé par la machine, seulement sur le canal qualifié."""
        canal = data.get("type")
        brut = data.get("status", data.get("light"))
        valeur = chiffre(brut) if type(brut) in (int, str) else None
        if (canal is not None and chiffre(canal) != CANAL_ECLAIRAGE) or valeur not in (0, 1):
            return
        self.noter(self.machine, "cloud_mqtt", instant, eclairage="allume" if valeur else "eteint")

    def limites_ventilation(self):
        declares = {champ for mesure, champ in VENTILATEURS.items() if self.machine.get(mesure)}
        return {"repos": limites_ventilation(None, declares),
                "impression": limites_ventilation(self.projet_consignes, declares)}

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
        reference = chiffre(projet.get("id", projet.get("taskid")))
        phase = self.etat_impression.cloud(statut, reference if reference and reference > 0 else None,
                                          chiffre(projet.get("print_status")), instant)
        source = "cloud_http" if details else "cloud_catalogue"
        self.limites_chauffe = {"repos": limites_repos(details), "impression": limites_impression(projet)}
        self.projet_consignes = projet
        self.noter(self.machine, source, instant, statut=phase)
        if phase is not None or (details and statut is None):
            self.alertes_thermiques.contexte(phase, self.etat_impression.projet)
        if self.impression_terminee():
            self.machine.pop("progression_pct", None)
            self.effacer_impression()
        elif statut in ("en_cours", "en_pause"):
            if projet:
                self.impression_cloud(projet, instant)
                self.noter_phase_impression(phase, instant, source)
            self.noter(self.machine, source, instant, progression_pct=borne(chiffre(projet.get("progress")), 0, 100))
        if etat == 1:
            self.temperatures(objet(details.get("parameter")), "cloud_http", instant)
            self.noter_ventilation(objet(details.get("parameter")), "cloud_http", instant)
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
        self.observer_erreur(rapport)
        data = rapport.get("data")
        if rapport.get("code") not in (None, 0, 200) or not isinstance(data, dict):
            return
        kind, action, state = (rapport.get(k) for k in ("type", "action", "state"))
        instant = self.horloge()
        if kind == "print" and isinstance(action, str) and isinstance(state, str):
            phase = self.etat_impression.mqtt(action, state, chiffre(data.get("taskid")), instant)
            self.noter(self.machine, "cloud_mqtt", instant, statut=phase)
            if phase is not None:
                self.alertes_thermiques.contexte(phase, self.etat_impression.projet)
            self.noter_phase_impression(phase, instant, "cloud_mqtt")
            if phase in TERMINAUX:
                self.machine.pop("progression_pct", None)
            if (phase == "en_cours" and chiffre(data.get("taskid")) == self.tache
                    and self.machine.get("erreur_machine", {}).get("valeur", {}).get("tache")):
                self.machine.pop("erreur_machine", None)
        impression = kind == "print" and action in ("update", "start") and state == "updated"
        if kind in ("tempature", "fan") or impression:
            self.temperatures(data, "cloud_mqtt", instant)
        if impression and not self.impression_terminee():
            self.noter(self.machine, "cloud_mqtt", instant,
                       progression_pct=borne(chiffre(data.get("progress")), 0, 100))
        if kind == "fan":
            self.noter_ventilation(data, "cloud_mqtt", instant)
        if kind == "print" and self.tache is not None and chiffre(data.get("taskid")) == self.tache:
            if (action, state) in (("start", "finished"), ("start", "stoped"), ("stop", "stoped")):
                self.tache_terminee = self.tache
                self.effacer_impression()
            elif impression or (action, state) == ("start", "printing"):
                self.noter_impression(data, data, "cloud_mqtt", instant)
            if self.tache is not None and (action == "update" or impression):
                reglages = reglages_projet(data)
                self.noter_ventilation(reglages, "cloud_mqtt", instant)
                self.noter_vitesse(reglages, "cloud_mqtt", instant)
            if self.tache is not None and "filename" in data:
                self.noter_chemin_apercu(data["filename"])
        if kind == "light" and action in ("query", "control") and state == "done":
            self.noter_eclairage(data, instant)
        if kind == "multiColorBox":
            if action == "autoUpdateInfo" and state == "done":
                lignes = data
            elif action in ("getInfo", "refresh", "setInfo", "autoUpdateDryStatus") and state == "success":
                lignes = data.get("multi_color_box")
            elif action == "feedFilament" and state == "done":
                lignes = data.get("multi_color_box")
            else:
                return
            for i, ligne in (boitiers(lignes) or {}).items():
                self.noter_ace(i, ligne, "cloud_mqtt", instant)

    def public(self, fiches=(), seuils_humidite=None):
        def publier_bobine(mesures):
            vues = {champ: mesure for champ, mesure in mesures.items() if champ not in ("rfid", "sku")}
            if rfid := mesures.get("rfid"):
                vues["identification"] = {**rfid, "valeur": rapprochement(rfid["valeur"],
                                                                       mesures.get("sku", {}).get("valeur"), fiches)}
            return vues

        machine = self.machine.copy()
        mode = machine.get("mode_vitesse")
        if mode and (libelle := self.libelles_vitesse.get(mode["valeur"])):
            machine["mode_vitesse_libelle"] = {**mode, "valeur": libelle}
        boitiers_ace = []
        for numero, box in sorted(self.ace.items()):
            mesures = dict(box["mesures"])
            humidite = mesures.get("humidite_pct", {}).get("valeur")
            if (isinstance(seuils_humidite, dict) and type(humidite) in (int, float) and
                    type(humidite) is not bool):
                mesures["humidite_etat"] = {**mesures["humidite_pct"], "valeur":
                    "critique" if humidite >= seuils_humidite["critique"] else
                    "attention" if humidite >= seuils_humidite["attention"] else "normale"}
            boitiers_ace.append({**box, "mesures": mesures,
                "emplacements": [{"numero": position, "mesures": publier_bobine(emplacement)}
                                 for position, emplacement in sorted(box["emplacements"].items())]})
        return {
            "machine": machine,
            "limites_chauffe": self.limites_chauffe,
            # Calculées à la lecture : un ventilateur devient réglable dès son premier relevé.
            "limites_ventilation": self.limites_ventilation(),
            "limites_eclairage": {"repos": limites_eclairage(), "impression": limites_eclairage()},
            # Modes annoncés par le projet suivi : la vitesse ne se règle jamais au repos.
            "limites_vitesse": {"repos": {}, "impression": {"print_speed_mode": sorted(self.libelles_vitesse)}
                                if self.libelles_vitesse else {}},
            "modes_vitesse": [{"valeur": code, "libelle": libelle} for code, libelle in sorted(self.libelles_vitesse.items())],
            "temperatures_recentes": self.thermique.points(self.horloge()),
            "alertes_thermiques": self.alertes_thermiques.public(self.horloge()),
            "chronologie_impression": list(self.chronologie_impression),
            "ace": {"etat": self.inventaire, "boitiers": boitiers_ace},
        }
