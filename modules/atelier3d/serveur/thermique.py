# SPDX-License-Identifier: GPL-3.0-or-later
"""Relevés de température des deux dernières heures du lecteur actif."""
from collections import deque
from datetime import datetime

CHAMPS = ("buse_c", "plateau_c", "consigne_buse_c", "consigne_plateau_c")
DUREE_S = 2 * 60 * 60


def minute(instant):
    return int(datetime.fromisoformat(instant).timestamp() // 60) * 60


class TemperaturesRecentes:
    def __init__(self):
        self.releves = deque(maxlen=DUREE_S // 60)

    def ajouter(self, instant, valeurs):
        if not any(valeurs.get(champ) is not None for champ in CHAMPS):
            return
        minute_releve = minute(instant)
        if self.releves and self.releves[-1][0] > minute_releve:
            return
        if not self.releves or self.releves[-1][0] != minute_releve:
            self.releves.append([minute_releve, None, None, None, None])
        point = self.releves[-1]
        for colonne, champ in enumerate(CHAMPS, 1):
            if valeurs.get(champ) is not None:
                point[colonne] = valeurs[champ]

    def points(self, instant):
        maintenant = minute(instant)
        return [point[:] for point in self.releves if maintenant - DUREE_S < point[0] <= maintenant]
