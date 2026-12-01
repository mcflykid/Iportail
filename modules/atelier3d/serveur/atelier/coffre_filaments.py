# SPDX-License-Identifier: GPL-3.0-or-later
import base64
import binascii
import json
import os
import socket

LIMITE = 64 * 1024


class CanalFilaments:
    def __init__(self, canal):
        self.canal = canal
        canal.settimeout(4)
        self.flux = canal.makefile("rb")

    def fermer(self):
        self.flux.close()
        self.canal.close()

    def _demander(self, demande):
        try:
            envoyer = json.dumps(demande, separators=(",", ":")).encode() + b"\n"
            if len(envoyer) > LIMITE:
                raise ValueError()
            self.canal.sendall(envoyer)
            ligne = self.flux.readline(LIMITE)
            if not ligne.endswith(b"\n"):
                raise ValueError()
            reponse = json.loads(ligne)
            if not isinstance(reponse, dict) or type(reponse.get("ok")) is not bool:
                raise ValueError()
        except (OSError, ValueError):
            self.fermer()
            raise OSError("Coffre des fiches indisponible") from None
        if not reponse["ok"]:
            raise OSError("Écriture ou lecture des fiches refusée")
        return reponse

    def lire(self):
        reponse = self._demander({"action": "lire"})
        valeur, empreinte = reponse.get("valeur"), reponse.get("empreinte")
        try:
            return (base64.b64decode(valeur, validate=True) if valeur is not None else None), empreinte
        except (TypeError, ValueError, binascii.Error):
            raise OSError("Coffre des fiches indisponible") from None

    def ecrire(self, octets, empreinte):
        self._demander({"action": "ecrire", "valeur": base64.b64encode(octets).decode("ascii"),
                        "empreinte": empreinte})


def ouvrir_canal_filaments():
    if os.environ.get("ATELIER3D_CANAL_FILAMENTS") == "1":
        return CanalFilaments(socket.socket(fileno=4))
    return None
