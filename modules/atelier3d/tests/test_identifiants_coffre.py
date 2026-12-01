import base64
import json
from pathlib import Path
import socket
import tempfile
import threading
import unittest

from atelier.identifiants_coffre import IdentifiantsCoffre
from anycubic.account_auth import AccountAuth


class IdentifiantsCoffreTest(unittest.TestCase):
    def test_ecrire_attend_accord_et_ne_cree_pas_de_fichier(self):
        ancien = b'{"email":"essai@example.invalid","password":"fictif"}'
        suivant = b'{"email":"essai@example.invalid","password":"autre-fictif"}'
        service, client = socket.socketpair()
        recus = []

        def repondre():
            with service, service.makefile("rb") as entree:
                service.sendall(json.dumps({"compte": base64.b64encode(ancien).decode()}).encode() + b"\n")
                for ok in (False, True):
                    recus.append(base64.b64decode(json.loads(entree.readline())["compte"], validate=True))
                    service.sendall(json.dumps({"ok": ok}).encode() + b"\n")

        serveur = threading.Thread(target=repondre)
        serveur.start()
        self.addCleanup(serveur.join, 3)
        coffre = IdentifiantsCoffre(client)
        self.addCleanup(coffre.fermer)
        with tempfile.TemporaryDirectory() as temporaire:
            fichier = Path(temporaire) / "ancien-compte"
            auth = AccountAuth(credentials=fichier, state=Path(temporaire) / "session", coffre=coffre)
            self.assertTrue(auth.identifiants_disponibles())
            self.assertTrue(auth._lire_identifiants() == ancien)
            with self.assertRaises(OSError):
                auth._ecrire_identifiants(suivant)
            self.assertTrue(auth._lire_identifiants() == ancien)
            auth._ecrire_identifiants(suivant)
            self.assertTrue(auth._lire_identifiants() == suivant)
            self.assertFalse(fichier.exists())
        self.assertTrue(recus == [suivant, suivant])
