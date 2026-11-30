import importlib.util
import os
import pathlib
import io
import json
import sys
import unittest
from types import ModuleType, SimpleNamespace
from unittest.mock import create_autospec, patch

try:
    from psnawp_api import PSNAWP as Psnawp
    from psnawp_api.models.client import Client as PsnawpClient
    from psnawp_api.models.user import User as PsnawpUser
except ImportError:
    Psnawp = PsnawpClient = PsnawpUser = None


CHEMIN = pathlib.Path(__file__).parents[1] / "modules" / "playstation" / "lecteur.py"
SPEC = importlib.util.spec_from_file_location("lecteur_psn", CHEMIN)
lecteur = importlib.util.module_from_spec(SPEC)
SPEC.loader.exec_module(lecteur)


class PlayStationFacadeTests(unittest.TestCase):
    def test_emploie_uniquement_la_facade_documentee_et_reduit_les_champs(self):
        appele = []
        profile = {"onlineId": "Profil simulé", "private": "ne doit pas ressortir"}
        trophees = SimpleNamespace(platinum=0, gold=2, silver=3, bronze=4)
        presence = {"basicPresence": {"availability": "unavailable", "primaryPlatformInfo": {"onlineStatus": "offline", "lastOnlineDate": "date"}}}
        client = SimpleNamespace(trophy_summary=lambda: SimpleNamespace(trophy_level=50, progress=0, earned_trophies=trophees))
        user = SimpleNamespace(online_id="Profil simulé", profile=lambda: profile, get_presence=lambda: presence)

        def fabrique(npsso):
            appele.append(npsso)
            return SimpleNamespace(me=lambda: client,
                                   user=lambda **kwargs: self._user_for_account(kwargs, user))

        os.environ["PSN_NPSSO"] = "A" * 64
        resultat = lecteur.lire(fabrique)
        self.assertEqual(appele, ["A" * 64])
        self.assertEqual(resultat["online_id"], "Profil simulé")
        self.assertEqual(resultat["earned_trophies"], {"platinum": 0, "gold": 2, "silver": 3, "bronze": 4})
        self.assertEqual(resultat["availability"], "offline")
        self.assertNotIn("private", str(resultat))

    def test_processus_garde_un_client_et_renvoie_une_ligne_json_par_lecture(self):
        creations = []
        resume = SimpleNamespace(trophy_level=1, progress=0,
                                 earned_trophies=SimpleNamespace(platinum=0, gold=0, silver=0, bronze=0))
        client = SimpleNamespace(trophy_summary=lambda: resume)
        user = SimpleNamespace(online_id="Test", profile=lambda: {"avatars": []},
                               get_presence=lambda: {"basicPresence": {"availability": "offline"}})
        module = ModuleType("psnawp_api")

        def fabriquer(code):
            creations.append(code)
            return SimpleNamespace(me=lambda: client,
                                   user=lambda **kwargs: self._user_for_account(kwargs, user))

        module.PSNAWP = fabriquer
        sortie = io.StringIO()
        with patch.dict(os.environ, {"PSN_NPSSO": "B" * 64}), patch.dict(sys.modules, {"psnawp_api": module}), \
                patch.object(sys, "stdin", io.StringIO("lire\nlire\n")), patch.object(sys, "stdout", sortie):
            lecteur.main()
        lignes = [json.loads(ligne) for ligne in sortie.getvalue().splitlines()]
        self.assertEqual(len(lignes), 2)
        self.assertEqual(creations, ["B" * 64])
        self.assertEqual([ligne["availability"] for ligne in lignes], ["offline", "offline"])

    def test_presence_invisible_ne_masque_pas_le_profil_ni_les_trophees(self):
        client = SimpleNamespace(trophy_summary=lambda: SimpleNamespace(trophy_level=11, progress=7,
                                     earned_trophies=SimpleNamespace(platinum=1, gold=2, silver=3, bronze=4)),
                                 )
        user = SimpleNamespace(online_id="Profil visible", profile=lambda: {"avatars": []},
                               get_presence=lambda: (_ for _ in ()).throw(RuntimeError("profil privé")))
        psnawp = SimpleNamespace(user=lambda **kwargs: self._user_for_account(kwargs, user))
        resultat = lecteur.lire_client(psnawp, user, client)
        self.assertEqual(resultat["online_id"], "Profil visible")
        self.assertEqual(resultat["trophy_level"], 11)
        self.assertIsNone(resultat["availability"])
        self.assertIsNone(resultat["game_title"])
        self.assertEqual(resultat["presence_access"], "inaccessible")
        user.get_presence = lambda: {"basicPresence": {"primaryPlatformInfo": None, "gameTitleInfoList": None}}
        self.assertIsNone(lecteur.lire_client(psnawp, user, client)["presence_account_status"])

    def test_presence_du_compte_avant_celle_d_une_plateforme(self):
        resume = SimpleNamespace(trophy_level=1, progress=0,
                                 earned_trophies=SimpleNamespace(platinum=0, gold=0, silver=0, bronze=0))
        client = SimpleNamespace(trophy_summary=lambda: resume)
        presence = {"basicPresence": {"onlineStatus": "online", "availability": "unavailable",
                                     "primaryPlatformInfo": {"onlineStatus": "offline", "platform": "PS5"}}}
        user = SimpleNamespace(online_id="Profil fictif", profile=lambda: {}, get_presence=lambda: presence)
        resultat = lecteur.lire_client(None, user, client)
        self.assertEqual(resultat["availability"], "online")
        self.assertEqual(resultat["presence_account_status"], "online")
        self.assertEqual(resultat["presence_availability"], "unavailable")
        self.assertEqual(resultat["presence_platform"], "PS5")
        self.assertEqual(resultat["presence_platform_status"], "offline")
        self.assertEqual(resultat["presence_access"], "accessible")

    def test_presence_hors_ligne_du_compte_prevaut_sur_une_plateforme_en_ligne(self):
        resume = SimpleNamespace(trophy_level=1, progress=0,
                                 earned_trophies=SimpleNamespace(platinum=0, gold=0, silver=0, bronze=0))
        client = SimpleNamespace(trophy_summary=lambda: resume)
        presence = {"basicPresence": {"onlineStatus": "offline", "availability": "availableToPlay",
                                     "primaryPlatformInfo": {"onlineStatus": "online"},
                                     "gameTitleInfoList": [{"titleName": "Jeu fictif"}]}}
        user = SimpleNamespace(online_id="Profil fictif", profile=lambda: {}, get_presence=lambda: presence)
        self.assertEqual(lecteur.lire_client(None, user, client)["availability"], "offline")

    @unittest.skipIf(Psnawp is None or PsnawpClient is None or PsnawpUser is None, "installer psnawp==3.0.3 pour l’autospec du contrat amont")
    def test_signature_et_methode_autospec_sur_psnawp_303(self):
        from importlib.metadata import version
        self.assertEqual(version("psnawp"), "3.0.3")
        client = create_autospec(PsnawpClient(None), spec_set=True)
        client.trophy_summary.return_value = SimpleNamespace(trophy_level=7, progress=0,
            earned_trophies=SimpleNamespace(platinum=0, gold=0, silver=0, bronze=0))
        utilisateur = create_autospec(PsnawpUser(None, "Profil autospec", "id-test"), spec_set=True)
        utilisateur.online_id = "Profil autospec"
        utilisateur.profile.return_value = {"avatars": []}
        utilisateur.get_presence.return_value = {"basicPresence": {"availability": "offline"}}
        psnawp = create_autospec(Psnawp, instance=True, spec_set=True)
        psnawp.user.return_value = utilisateur
        psnawp.me.return_value = client
        with patch.dict(os.environ, {"PSN_NPSSO": "C" * 64}):
            resultat = lecteur.lire(lambda code: psnawp)
        self.assertEqual(resultat["online_id"], "Profil autospec")
        self.assertEqual(resultat["availability"], "offline")
        self.assertEqual(resultat["trophy_level"], 7)
        client.trophy_summary.assert_called_once_with()
        psnawp.user.assert_called_once_with(online_id="me")
        psnawp.me.assert_called_once_with()
        utilisateur.profile.assert_called_once_with()
        utilisateur.get_presence.assert_called_once_with()
        utilisateur.get_presence.side_effect = lecteur.PSNAWPForbiddenError("réponse simulée")
        with patch.dict(os.environ, {"PSN_NPSSO": "C" * 64}):
            resultat = lecteur.lire(lambda code: psnawp)
        self.assertEqual(resultat["presence_access"], "refused")

    def _user_for_account(self, arguments, user):
        self.assertEqual(arguments, {"online_id": "me"})
        return user


if __name__ == "__main__":
    unittest.main()
