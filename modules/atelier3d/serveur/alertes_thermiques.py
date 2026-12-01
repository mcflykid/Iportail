# SPDX-License-Identifier: GPL-3.0-or-later
"""Suivi consultatif des écarts de chauffe, par zone et par tâche."""
from datetime import datetime
import math
import secrets

PHASES = {"prechauffage", "en_cours"}
SILENCE_MAX_S = 90
ZONES = {"buse": ("nozzle", 500, 300), "plateau": ("hotbed", 200, 600)}


def nombre(valeur):
    return type(valeur) is int or (type(valeur) is float and math.isfinite(valeur))


class Chauffe:
    def __init__(self):
        self.consigne = None
        self.dernier = None
        self.episode = None
        self.suspendre()

    def suspendre(self):
        self.stabilisee = False
        self.ecart_depuis = None
        self.suspendue = True

    def publier(self, maintenant):
        if self.episode is None:
            return None
        return {**self.episode, "suspendue": self.suspendue or maintenant - self.dernier > SILENCE_MAX_S}

    def signaler(self, type_, mesure, source, instant, duree=0, fixe=False):
        meme_episode = self.episode is not None and type_ == self.episode["type"]
        self.episode = {
            "id": self.episode["id"] if meme_episode else secrets.token_hex(16),
            "type": type_, "consigne": self.consigne, "mesure": mesure,
            "source": source, "horodatage": instant,
            "duree_s": max(duree, self.episode["duree_s"]) if meme_episode else duree,
            "fixe": fixe,
        }

    def relever(self, mesure, consigne, source, instant, maintenant, phase, maximum, delai):
        if self.dernier is not None and maintenant < self.dernier:
            return
        if nombre(consigne) and 0 <= consigne <= maximum and consigne != self.consigne:
            self.__init__()
            self.consigne = consigne
        if not nombre(consigne) or not 0 < consigne <= maximum or not nombre(mesure):
            self.suspendre()
            return
        if self.dernier is not None and maintenant - self.dernier > SILENCE_MAX_S:
            self.suspendre()
        self.dernier = maintenant
        self.suspendue = False
        if not -40 <= mesure <= maximum:
            self.stabilisee = False
            self.ecart_depuis = None
            self.signaler("mesure_incoherente", None, source, instant)
            return
        lente = phase == "prechauffage"
        ecart = consigne - mesure
        seuil_fin = 3 if lente else 5
        if self.episode and (self.episode["type"] == "mesure_incoherente" or ecart <= seuil_fin):
            self.episode = None
        if abs(ecart) <= 5:
            self.stabilisee = True
        if self.episode:
            self.signaler(self.episode["type"], mesure, source, instant, fixe=self.episode["fixe"])
            return
        if ecart <= (5 if lente else 10) or (not lente and not self.stabilisee):
            self.ecart_depuis = None
            return
        if self.ecart_depuis is None:
            self.ecart_depuis = maintenant
            self.valeur_fixe = mesure
        elif self.valeur_fixe != mesure:
            self.valeur_fixe = None
        duree = int(maintenant - self.ecart_depuis)
        if duree >= (delai if lente else 60):
            self.signaler("lente" if lente else "baisse", mesure, source, instant, duree,
                          fixe=self.valeur_fixe is not None)


class AlertesThermiques:
    def __init__(self):
        self.phase = self.tache = None
        self.interrompu = False
        self.zones = {zone: Chauffe() for zone in ZONES}

    def contexte(self, phase, tache):
        self.interrompu = phase in (None, "hors_ligne")
        if self.interrompu:
            for chauffe in self.zones.values():
                chauffe.suspendre()
            return
        if (phase, tache) == (self.phase, self.tache):
            return
        if phase in PHASES and self.phase in PHASES and tache == self.tache:
            for chauffe in self.zones.values():
                chauffe.episode = chauffe.ecart_depuis = None
        else:
            self.zones = {zone: Chauffe() for zone in ZONES}
        self.phase, self.tache = phase, tache

    def observer(self, rapport, source, instant):
        if self.interrompu or self.phase not in PHASES or self.tache is None:
            return
        maintenant = datetime.fromisoformat(instant).timestamp()
        for zone, (canal, maximum, delai) in ZONES.items():
            mesure, consigne = f"curr_{canal}_temp", f"target_{canal}_temp"
            if mesure in rapport or consigne in rapport:
                self.zones[zone].relever(rapport.get(mesure), rapport.get(consigne), source, instant,
                                         maintenant, self.phase, maximum, delai)

    def public(self, instant):
        maintenant = datetime.fromisoformat(instant).timestamp()
        return [{"zone": zone, **episode} for zone, chauffe in self.zones.items()
                if (episode := chauffe.publier(maintenant))]
