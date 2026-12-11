# SPDX-License-Identifier: GPL-3.0-or-later
import asyncio
import hashlib
import json
import time
from datetime import datetime, timedelta
from paho.mqtt import client as mqtt
from anycubic.http_transport import AnycubicRateLimited
from consignes import (
    ACTION_FAMILLE, CIBLES, analyser, entier as entier_consigne, famille, limites_eclairage,
    limites_impression, limites_repos, limites_ventilation, limites_vitesse, mode_detail,
)
from emplacement_ace import prevol_emplacement, profil_admis
from filament_ace import ORDRES_FILAMENT, OperationFilament, emplacement_admis, prevol_filament
from pilotage import (
    PHASES_PILOTABLES, identifiant, lire_details, transmettre_camera, transmettre_commande,
    transmettre_consigne, transmettre_emplacement, transmettre_filament, transmettre_relais,
    transmettre_sechage,
)
from releves import VENTILATEURS, date, chiffre, objet
from relais_ace import ETATS_AVANT_RELAIS, prevol_relais
from sechage_ace import ETATS_AVANT_SECHAGE, prevol_sechage


class SuiviPilotage:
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
        if not self.cible_en_ligne() or self.axes.attente:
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
            if action == "secher" and self.fiches_filament is not None:
                compte, machine = self.contexte_filaments(self.selection)
                reglages = await asyncio.to_thread(self.fiches_filament.lire_reglages_ace, compte, machine)
                plan = calculer(action, cible, detail, reglages["sechage"])
            else:
                plan = calculer(action, cible, detail)
        if not self.lancement_disponible() or not self.reglage_ace_mqtt_compatible(action, depuis, choix, plan["contexte"]):
            raise ValueError("État modifié")
        contenu = json.dumps([action, choix, self.selection, self.client.revision, plan], sort_keys=True)
        preuve = hashlib.blake2s(contenu.encode(), key=self.cle_reglage_ace, digest_size=16).hexdigest()
        return {"imprimante": self.selection, "preuve": preuve, **plan}

    async def preparer_reglage_ace(self, action, choix=None, imprimante=None):
        async with self.lock:
            if imprimante != self.selection:
                return {}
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
                if action == "secher":
                    return await transmettre_sechage(self.entetes_pilotage(), action, imprimante,
                                                     plan["temperature"], plan["duree"])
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

    async def preparer_filament(self, action, choix, imprimante=None):
        async with self.lock:
            if imprimante != self.selection:
                return {}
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
