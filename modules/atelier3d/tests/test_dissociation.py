import asyncio
from pathlib import Path
import tempfile
import unittest
from types import SimpleNamespace
from unittest.mock import patch

from anycubic.account_auth import AccountAuth
from lecteur import Suivi


class CompteDissocie(unittest.IsolatedAsyncioTestCase):
    async def test_un_repli_reapparu_ne_reveille_pas_le_compte(self):
        with tempfile.TemporaryDirectory() as temporaire:
            prive = Path(temporaire)
            identifiants = prive / "anycubic-account"
            session = prive / "account-session.json"
            secours = prive / "anycubic-token"
            marqueur = prive / "compte-dissociation"
            (prive / "slicer-token").mkdir()
            (prive / "slicer-token" / "anycubic-token").write_text("jeton-surveille-fictif")
            secours.write_text("jeton-historique-fictif")
            session.write_text('{"access_token":"ancien-fictif"}')
            identifiants.write_text('{"email":"a@example.invalid","password":"fictif"}')
            for phase in ("purge", "dissocie"):
                marqueur.write_text(phase)
                for coffre in (None, type("Coffre", (), {"contenu": b"identifiants fictifs"})()):
                    with self.subTest(phase=phase, coffre=coffre is not None):
                        auth = AccountAuth(identifiants, session, secours, coffre)
                        self.assertEqual(auth.state, {})
                        self.assertFalse(auth.identifiants_disponibles())
                        self.assertEqual(await auth.token(None), "")
            marqueur.write_text("associe-fichier")
            identifiants.unlink()
            self.assertEqual(await AccountAuth(identifiants, session, secours).token(None), "")
            marqueur.write_text("associe-coffre")
            identifiants.write_text('{"email":"ancien@example.invalid","password":"fictif"}')
            self.assertFalse(AccountAuth(identifiants, session, secours).identifiants_disponibles())
            self.assertEqual(await AccountAuth(identifiants, session, secours).token(None), "")

    async def test_un_apercu_tardif_ne_repeuple_pas_le_cache_apres_changement(self):
        suivi = Suivi(None)
        suivi.client = SimpleNamespace(anycubic_auth=SimpleNamespace(api_user_id=101))
        suivi.cible = (7,)
        suivi.selection = "a" * 32
        cle_locale = suivi.cle_thermique()
        self.assertIsNotNone(cle_locale)
        suivi.url_pour_apercu = lambda _reference: "https://apercu.invalid/identique"
        appel = asyncio.Event()
        reprendre = asyncio.Event()

        async def lire(_url):
            appel.set()
            await reprendre.wait()
            return b"apercu fictif"

        with patch("suivi_historique.telecharger_apercu", lire):
            ancien = asyncio.create_task(suivi.lire_apercu("reference"))
            await asyncio.wait_for(appel.wait(), 1)
            await suivi.reinitialiser_session()
            self.assertIsNone(suivi.selection)
            suivi.client = SimpleNamespace(anycubic_auth=SimpleNamespace(api_user_id=202))
            suivi.cible = (7,)
            self.assertNotEqual(cle_locale, suivi.cle_thermique())
            reprendre.set()
            self.assertIsNone(await ancien)
            self.assertIsNone(suivi.cache_apercu)
