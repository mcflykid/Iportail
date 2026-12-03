# SPDX-License-Identifier: GPL-3.0-or-later
"""Conservation locale des extrêmes mesurés par jour UTC, compte et imprimante."""
import json
import re
from datetime import datetime, timezone
from pathlib import Path
from threading import Lock

from atelier.dossiers import lire_fichier_prive, ouvrir_dossier_prive, remplacer_fichier_prive
from tendances import jours_recents

FICHIER = "temperatures-journalieres.json"
OCTETS_MAX = 65_536
CIBLES_MAX = 16
JOURS_MAX = 30
BORNES = (500, 200)


def _valide(valeur, maximum):
    return type(valeur) in (float, int) and -40 <= valeur <= maximum


def _plage_valide(plage, maximum):
    return (plage is None or
            (type(plage) is list and len(plage) == 2 and
             all(_valide(v, maximum) for v in plage) and plage[0] <= plage[1]))


class ArchivesThermiques:
    def __init__(self, dossier):
        self.dossier = Path(dossier)
        self.verrou = Lock()

    def _lire(self, dossier, jours):
        ancien = lire_fichier_prive(dossier, FICHIER, OCTETS_MAX)
        if ancien is None:
            return ancien, {}
        contenu = json.loads(ancien)
        if type(contenu) is not dict or len(contenu) > CIBLES_MAX:
            raise ValueError("Archives thermiques invalides")
        archives = {}
        for cle, mesures in contenu.items():
            if not re.fullmatch(r"[a-f0-9]{64}", cle) or type(mesures) is not dict or len(mesures) > JOURS_MAX:
                raise ValueError("Archives thermiques invalides")
            for jour in jours & mesures.keys():
                valeurs = mesures[jour]
                if (type(valeurs) is not list or len(valeurs) != 2
                        or not all(_plage_valide(p, max_) for p, max_ in zip(valeurs, BORNES))):
                    raise ValueError("Archives thermiques invalides")
                archives.setdefault(cle, {})[jour] = valeurs
        return ancien, archives

    def ajouter(self, cle, aujourd_hui, points):
        jours = set(jours_recents(aujourd_hui, JOURS_MAX))
        with self.verrou, ouvrir_dossier_prive(self.dossier) as dossier:
            ancien, archives = self._lire(dossier, jours)
            for instant, buse, plateau, *_ in points:
                jour = datetime.fromtimestamp(instant, timezone.utc).date().isoformat()
                if cle is None or jour not in jours or (buse is None and plateau is None):
                    continue
                ligne = archives.setdefault(cle, {}).setdefault(jour, [None, None])
                for i, valeur in enumerate((buse, plateau)):
                    if _valide(valeur, BORNES[i]):
                        bornes = ligne[i] or [valeur, valeur]
                        ligne[i] = [min(bornes[0], valeur), max(bornes[1], valeur)]
            if len(archives) > CIBLES_MAX:
                cible = min((k for k in archives if k != cle), key=lambda k: (max(archives[k]), k))
                del archives[cible]
            contenu = json.dumps(archives, separators=(",", ":"), sort_keys=True).encode()
            if contenu != ancien and (ancien is not None or archives):
                if len(contenu) > OCTETS_MAX:
                    raise ValueError("Archives thermiques trop grandes")
                remplacer_fichier_prive(dossier, FICHIER, contenu)

    def lire(self, cle, aujourd_hui):
        with self.verrou, ouvrir_dossier_prive(self.dossier) as dossier:
            return self._lire(dossier, set(jours_recents(aujourd_hui, JOURS_MAX)))[1].get(cle, {})
