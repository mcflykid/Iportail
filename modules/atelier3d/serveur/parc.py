# SPDX-License-Identifier: GPL-3.0-or-later
"""Vue privée du parc, dérivée exclusivement des observations du catalogue Cloud."""
from collections import deque

from releves import chiffre
from renommage import nom_imprimante

LIMITE = 32
FRAICHEUR_S = 120
CONTINUITE_S = 90
INCIDENT_S = 180


class ParcMachines:
    def __init__(self):
        self.imprimantes = {}
        self.depuis = {}
        self.incidents = set()
        self.evenements = deque(maxlen=32)
        self.total = 0
        self.observation = None

    def noter(self, catalogue, horodatage, maintenant):
        if self.observation is None or maintenant - self.observation > CONTINUITE_S:
            self.depuis.clear()
        self.observation = maintenant
        self.total = len(catalogue)
        lignes = {}
        for i, (reference, entree) in enumerate(catalogue.items(), 1):
            if i > LIMITE:
                break
            etat = {0: "hors_ligne", 1: "en_ligne"}.get(chiffre(entree.get("device_status")), "inconnue")
            activite = {1: "au_repos", 2: "impression"}.get(chiffre(entree.get("is_printing")))
            lignes[reference] = {
                "id": reference,
                "nom": nom_imprimante(entree.get("name")) or "Kobra S1" + (f" · {i}" if self.total > 1 else ""),
                "etat": etat, "activite": activite if etat == "en_ligne" else None,
                "horodatage": horodatage,
            }
            if etat == "hors_ligne":
                depuis = self.depuis.setdefault(reference, maintenant)
                if maintenant - depuis >= INCIDENT_S and reference not in self.incidents:
                    self.incidents.add(reference)
                    self.evenements.appendleft({"id": reference, "type": "hors_ligne", "horodatage": horodatage})
            else:
                self.depuis.pop(reference, None)
                if etat == "en_ligne" and reference in self.incidents:
                    self.incidents.remove(reference)
                    self.evenements.appendleft({"id": reference, "type": "retour", "horodatage": horodatage})
        self.imprimantes = lignes
        self.incidents.intersection_update(lignes)
        for reference in self.depuis.keys() - lignes.keys():
            del self.depuis[reference]
        self.evenements = deque((e for e in self.evenements if e["id"] in lignes), maxlen=32)

    def public(self, maintenant, disponible):
        etat = "indisponible"
        if disponible and self.observation is not None:
            etat = "ancien" if maintenant - self.observation > FRAICHEUR_S else "disponible"
        imprimantes = []
        for reference, ligne in self.imprimantes.items():
            affichage = {**ligne, "incident": reference in self.incidents}
            if etat != "disponible":
                affichage.update(etat=etat, activite=None)
            imprimantes.append(affichage)
        return {"etat": etat, "total": self.total, "imprimantes": imprimantes,
                "evenements": list(self.evenements)[:8]}
