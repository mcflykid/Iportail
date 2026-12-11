"""Journal local borné des ordres et de leurs accusés de réception."""

import json
import re
from pathlib import Path
from threading import Lock

from atelier.dossiers import lire_fichier_prive, ouvrir_dossier_prive, remplacer_fichier_prive


_FICHIER = "commandes.json"
_OCTETS_MAX = 65_536
_ACTIONS = {"pause", "reprise", "arreter", "lancer", "lancer-interne", "lancer-usb", "reimprimer",
            "secher", "arreter-sechage", "charger", "decharger", "chauffer", "ventiler", "eclairer", "regler-vitesse",
            "activer-relais", "desactiver-relais", "modifier-bobine",
            "deplacer", "origine", "liberer-moteurs", "renommer-fichier", "renommer-imprimante", "deplacer-fichier", "supprimer-fichier", "supprimer-fichier-imprimante",
            "ouvrir-camera", "fermer-camera", "lire-notifications", "effacer-notifications"}
_RESULTATS = {"en_cours", "acceptee", "rejetee", "incertaine"}
_IDENTIFIANT = re.compile(r"[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}")


def _valider(entree):
    if (type(entree) is not dict or set(entree) != {"id", "action", "date", "resultat"}
            or type(entree["id"]) is not str or not _IDENTIFIANT.fullmatch(entree["id"])
            or type(entree["action"]) is not str or entree["action"] not in _ACTIONS
            or type(entree["date"]) is not int or not 0 <= entree["date"] <= 9_999_999_999_999
            or type(entree["resultat"]) is not str or entree["resultat"] not in _RESULTATS):
        raise ValueError("Événement de commande invalide")


class JournalCommandes:
    def __init__(self, dossier, *, limite=100):
        if not 1 <= limite <= 100:
            raise ValueError("Capacité du journal invalide")
        self.dossier = Path(dossier)
        self.limite = limite
        self.verrou = Lock()
        self.actifs = set()

    def _lire(self, dossier):
        donnees = lire_fichier_prive(dossier, _FICHIER, _OCTETS_MAX)
        lignes = [] if donnees is None else json.loads(donnees)
        if type(lignes) is not list or len(lignes) > 100:
            raise ValueError("Journal invalide")
        for ligne in lignes:
            # L’ancien libellé persiste dans les volumes déjà utilisés.
            if type(ligne) is dict and ligne.get("action") == "lancer-file-attente":
                ligne["action"] = "lancer"
            _valider(ligne)
        if len({ligne["id"] for ligne in lignes}) != len(lignes):
            raise ValueError("Événements de commande en double")
        return lignes

    def lire(self):
        with self.verrou, ouvrir_dossier_prive(self.dossier) as dossier:
            return [
                {"action": ligne["action"], "date": ligne["date"],
                 "resultat": "incertaine" if (ligne["resultat"] == "en_cours"
                                               and ligne["id"] not in self.actifs)
                 else ligne["resultat"]}
                for ligne in reversed(self._lire(dossier)[-self.limite:])
            ]

    def noter(self, entree):
        _valider(entree)
        with self.verrou, ouvrir_dossier_prive(self.dossier) as dossier:
            lignes = self._lire(dossier)
            identifiant = entree["id"]
            index = next((i for i, ligne in enumerate(lignes) if ligne["id"] == identifiant), None)
            if entree["resultat"] == "en_cours" and index is None:
                lignes.append(entree)
            elif (index is not None and entree["resultat"] != "en_cours"
                  and lignes[index] == {**entree, "resultat": "en_cours"}):
                lignes[index] = entree
            else:
                raise ValueError("Transition de commande invalide")
            remplacer_fichier_prive(dossier, _FICHIER, json.dumps(lignes[-self.limite:], separators=(",", ":")).encode())
            if entree["resultat"] == "en_cours":
                self.actifs.add(identifiant)
                self.actifs.intersection_update(ligne["id"] for ligne in lignes[-self.limite:])
            else:
                self.actifs.discard(identifiant)
