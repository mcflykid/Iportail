"""Canal privé du lecteur vers le coffre du processus Iportail."""
import base64
import binascii
import json
import socket


class ConfirmationCompteIndeterminee(OSError):
    """Le coffre a pu enregistrer le compte sans que le lecteur reçoive l’accord."""


class IdentifiantsCoffre:
    LIMITE_TRAME = 24 * 1024

    def __init__(self, canal):
        self.canal = canal
        self.canal.settimeout(3)
        self.entree = canal.makefile("rb")
        try:
            arrivee = self._lire()
            if set(arrivee) != {"compte"}:
                raise ValueError()
            compte = arrivee["compte"]
            self.contenu = base64.b64decode(compte, validate=True) if compte is not None else None
        except (OSError, ValueError, TypeError, binascii.Error):
            self.fermer()
            raise OSError("Identifiants du coffre indisponibles.") from None

    @classmethod
    def ouvrir(cls):
        return cls(socket.socket(fileno=3))

    def _lire(self):
        try:
            ligne = self.entree.readline(self.LIMITE_TRAME + 1)
            if len(ligne) > self.LIMITE_TRAME or not ligne.endswith(b"\n"):
                raise ValueError()
            message = json.loads(ligne)
            if not isinstance(message, dict):
                raise ValueError()
            return message
        except (OSError, ValueError):
            raise OSError("Canal du coffre indisponible.") from None

    def ecrire(self, contenu):
        try:
            message = json.dumps({"compte": base64.b64encode(contenu).decode("ascii")}).encode("ascii") + b"\n"
            if len(message) > self.LIMITE_TRAME:
                raise OSError()
            self.canal.sendall(message)
            reponse = self._lire()
            if set(reponse) != {"ok"} or type(reponse["ok"]) is not bool:
                raise OSError()
        except OSError:
            self.fermer()
            raise ConfirmationCompteIndeterminee("Confirmation du compte indisponible.") from None
        if not reponse["ok"]:
            raise OSError("Enregistrement dans le coffre refusé.")
        self.contenu = contenu

    def fermer(self):
        self.entree.close()
        self.canal.close()
