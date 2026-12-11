import base64
import json
import os
from pathlib import Path
import socket
import tempfile
import threading
import time
import unittest
from unittest.mock import AsyncMock, patch

from atelier.identifiants_coffre import IdentifiantsCoffre
from anycubic.account_auth import AccountAuth


def jeton(sujet):
    contenu = {"iss": "https://uc.makeronline.com", "tokenType": "access-token",
               "sub": sujet, "exp": time.time() + 3600}
    return "e30." + base64.urlsafe_b64encode(json.dumps(contenu).encode()).decode().rstrip("=") + ".fictif"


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


class AccordCompteTest(unittest.IsolatedAsyncioTestCase):
    async def test_le_renouvellement_au_plafond_reste_en_memoire(self):
        with tempfile.TemporaryDirectory() as temporaire:
            dossier = Path(temporaire)
            fichier = dossier / "session"
            temoin = dossier / "quota"
            auth = AccountAuth(credentials=dossier / "compte", state=fichier, fallback=dossier / "secours")
            initial = jeton("compte-fictif")
            auth.save({"access_token": initial, "refresh_token": "precedent"})
            avant = fichier.read_bytes()
            auth.post = AsyncMock(return_value={"access_token": jeton("compte-fictif"), "refresh_token": "suivant"})
            with patch.dict(os.environ, {"ATELIER3D_TEMOIN_ECRITURE": str(temoin)}):
                temoin.write_text("0")
                await auth.refresh(None)
                self.assertEqual(auth.state["refresh_token"], "suivant")
                self.assertEqual(fichier.read_bytes(), avant)
                temoin.write_text("1")
                await auth.refresh(None)
                self.assertEqual(json.loads(fichier.read_bytes())["refresh_token"], "suivant")

    async def verifier_session(self, *, accord_perdu):
        ancien = b'{"email":"ancien@example.invalid","password":"fictif"}'
        service, client = socket.socketpair()
        with service, client, tempfile.TemporaryDirectory() as temporaire:
            service.sendall(json.dumps({"compte": base64.b64encode(ancien).decode()}).encode() + b"\n")
            coffre = IdentifiantsCoffre(client)
            self.addCleanup(coffre.fermer)
            client.settimeout(0.02)
            fichier = Path(temporaire) / "session"
            auth = AccountAuth(state=fichier, coffre=coffre)

            precedent = jeton("ancien")
            auth.save({"access_token": precedent})
            auth._login_result = AsyncMock(return_value={"access_token": jeton("nouveau")})
            if not accord_perdu:
                service.sendall(b'{"ok":false}\n')
            with self.assertRaises(ValueError):
                await auth.configure(None, "nouveau@example.invalid", "fictif")
            if accord_perdu:
                self.assertFalse(fichier.exists())
                self.assertEqual(auth.state, {})
                self.assertEqual(client.fileno(), -1)
            else:
                self.assertEqual(auth.state["access_token"], precedent)
                self.assertEqual(json.loads(fichier.read_bytes())["access_token"], precedent)

    async def test_confirmation_perdue_ecarte_la_session_precedente(self):
        await self.verifier_session(accord_perdu=True)

    async def test_refus_explicite_preserve_la_session_precedente(self):
        await self.verifier_session(accord_perdu=False)
