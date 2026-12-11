# SPDX-License-Identifier: GPL-3.0-or-later
"""Notes privées associées à un compte, une imprimante et une tâche."""
import json
import re
from pathlib import Path
from threading import Lock
import time

from atelier.dossiers import lire_fichier_prive, ouvrir_dossier_prive, remplacer_fichier_prive

FICHIER = "notes-impressions.json"
OCTETS_MAX = 131_072
NOTES_MAX = 2_000


class NotesHistorique:
    def __init__(self, dossier):
        self.dossier = Path(dossier)
        self.verrou = Lock()

    def _lire(self, dossier):
        ancien = lire_fichier_prive(dossier, FICHIER, OCTETS_MAX)
        if ancien is None:
            return ancien, {}
        contenu = json.loads(ancien)
        if type(contenu) is not dict or len(contenu) > NOTES_MAX:
            raise ValueError("Notes d’impression invalides")
        notes = {}
        for cle, valeur in contenu.items():
            if (not re.fullmatch(r"[a-f0-9]{64}", cle) or type(valeur) is not dict
                    or set(valeur) != {"note", "modifie_le"}
                    or type(valeur["note"]) is not int or not 1 <= valeur["note"] <= 5
                    or type(valeur["modifie_le"]) is not int or valeur["modifie_le"] < 0):
                raise ValueError("Notes d’impression invalides")
            notes[cle] = valeur
        return ancien, notes

    def lire(self, cle):
        if not re.fullmatch(r"[a-f0-9]{64}", cle or ""):
            return None
        with self.verrou, ouvrir_dossier_prive(self.dossier) as dossier:
            return self._lire(dossier)[1].get(cle)

    def noter(self, cle, note):
        if not re.fullmatch(r"[a-f0-9]{64}", cle or "") or type(note) is not int or not 1 <= note <= 5:
            raise ValueError("Note invalide")
        with self.verrou, ouvrir_dossier_prive(self.dossier) as dossier:
            ancien, notes = self._lire(dossier)
            notes[cle] = {"note": note, "modifie_le": int(time.time())}
            anciennes = sorted((k for k in notes if k != cle), key=lambda k: (notes[k]["modifie_le"], k))
            while len(notes) > NOTES_MAX or len(contenu := json.dumps(
                    notes, separators=(",", ":"), sort_keys=True).encode()) > OCTETS_MAX:
                if not anciennes:
                    raise ValueError("Notes d’impression trop grandes")
                del notes[anciennes.pop(0)]
            if contenu != ancien:
                remplacer_fichier_prive(dossier, FICHIER, contenu)
            return notes[cle]
