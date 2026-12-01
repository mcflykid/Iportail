"""Contrat des déplacements de filament et observations de l’ACE."""

from prevol_machine import ace_unique, alimentation_au_repos, verifier_machine_au_repos
from releves import boitiers, chiffre, emplacement_charge, objet, slots

ORDRES_FILAMENT = {"charger": 1, "decharger": 2}
DELAI_FIN_S = 15 * 60


def emplacement_admis(choix):
    return type(choix) is int and choix in range(1, 5)


def prevol_filament(action, choix, cible, detail):
    verifier_machine_au_repos(cible, detail)
    boite, modele = ace_unique(detail)
    charge = emplacement_charge(boite)
    if action == "charger" and emplacement_admis(choix) and charge == 0:
        emplacement = choix
    elif action == "decharger" and choix is None and emplacement_admis(charge):
        emplacement = charge
    else:
        raise ValueError("Trajet du filament indisponible")
    if chiffre(objet(boite.get("drying_status")).get("status")) != 0 or not alimentation_au_repos(boite):
        raise ValueError("Boîtier occupé")
    bobine = (slots(boite, modele) or {}).get(emplacement, {})
    if bobine.get("occupation") != "occupe" or not bobine.get("matiere") or not bobine.get("couleurs"):
        raise ValueError("Bobine non identifiée")
    bruts = boite["slots"]
    indexes = any("index" in objet(slot) for slot in bruts)
    brut = next(slot for i, slot in enumerate(bruts) if isinstance(slot, dict)
                and (chiffre(slot.get("index")) if indexes else i) == emplacement - 1)
    # Les identifiants de bobine restent dans la preuve et ne sont jamais renvoyés au navigateur.
    identite = {champ: brut[champ] for champ in ("rfid", "rfid_id", "sku")
                if type(brut.get(champ)) in (str, bool, int)}
    return {"modele": modele, "emplacement": emplacement, "matiere": bobine["matiere"],
            "couleurs": bobine["couleurs"], "contexte": [charge, identite, chiffre(boite.get("model_id")),
                                                        chiffre(objet(detail.get("project")).get("id"))]}


class OperationFilament:
    def __init__(self, action, emplacement, debut):
        self.action = action
        self.emplacement = emplacement
        self.debut = debut
        self.phase = "attente"

    def verrouille(self):
        return self.phase not in ("termine", "repos_retabli")

    def observer(self, rapport, instant):
        if (instant <= self.debut or not self.verrouille() or rapport.get("type") != "multiColorBox"
                or rapport.get("action") != "feedFilament" or rapport.get("state") != "done"
                or rapport.get("code") not in (None, 0, 200)):
            return
        boites = boitiers(objet(rapport.get("data")).get("multi_color_box")) or {}
        boite = boites.get(0)
        if not boite:
            return
        donnees = objet(boite.get("feed_status"))
        type_ordre = chiffre(donnees.get("type"))
        charge = emplacement_charge(boite)
        etape = chiffre(donnees.get("current_status"))
        index = donnees.get("slot_index")
        if donnees.get("code") not in (None, 0, "0"):
            return
        if self.action == "charger":
            if type_ordre != 1 or (index is not None and chiffre(index) != self.emplacement - 1):
                return
            fini = etape == 10 and charge == self.emplacement
        else:
            if type_ordre != 2 and not (self.phase == "en_cours" and type_ordre == 3 and etape == 11):
                return
            fini = etape == 11 and charge == 0
        if etape in (1, 2, 3):
            self.phase = "en_cours"
        elif fini and self.phase == "en_cours":
            self.phase = "termine"

    def constater_cloud(self, cible, detail, instant):
        if instant <= self.debut or not self.verrouille():
            return
        try:
            verifier_machine_au_repos(cible, detail)
            boite, _ = ace_unique(detail)
        except ValueError:
            return
        donnees = objet(boite.get("feed_status"))
        etape = chiffre(donnees.get("current_status"))
        type_ordre = chiffre(donnees.get("type"))
        charge = emplacement_charge(boite)
        fin_coherente = ((self.action == "charger" and etape == 10 and type_ordre == 1 and charge == self.emplacement)
                         or (self.action == "decharger" and etape == 11 and type_ordre in (2, 3) and charge == 0))
        if fin_coherente and donnees.get("code") in (None, 0, "0"):
            self.phase = "termine"
        elif instant - self.debut > DELAI_FIN_S and charge is not None and alimentation_au_repos(boite):
            # Un état au repos débloque la suite. Il ne prouve pas l'issue de la demande.
            self.phase = "repos_retabli"

    def public(self, instant):
        phase = self.phase
        if self.verrouille() and instant - self.debut > DELAI_FIN_S:
            phase = "non_confirme"
        return {"action": self.action, "emplacement": self.emplacement, "phase": phase}
