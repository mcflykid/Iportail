import json
import unittest
from unittest.mock import Mock

from bilan_mqtt import DELAI_BILAN_S, BilanMqtt, sonder, trier

MAINTENANT = 1_796_000_000.0


def charge(**contenu):
    return json.dumps(contenu).encode()


class Tri(unittest.TestCase):
    def test_message_ordinaire_accepte(self):
        self.assertEqual(trier(False, charge(type="tempature", data={}), False, 720 * 1024, MAINTENANT),
                         ("accepte", {"type": "tempature", "data": {}}))

    def test_message_retenu_garde_seulement_s_il_est_recent(self):
        recent = charge(type="print", timestamp=int((MAINTENANT - 30) * 1000))
        ancien = charge(type="print", timestamp=int((MAINTENANT - 3 * 86400) * 1000))
        sans_date = charge(type="print")
        self.assertEqual(trier(True, recent, False, 720 * 1024, MAINTENANT)[0], "retenu_recent")
        self.assertEqual(trier(True, ancien, False, 720 * 1024, MAINTENANT), ("retenu_ancien", None))
        self.assertEqual(trier(True, sans_date, False, 720 * 1024, MAINTENANT), ("retenu_ancien", None))

    def test_illisible_ou_trop_grand(self):
        self.assertEqual(trier(False, b"\xff{", False, 720 * 1024, MAINTENANT), ("illisible", None))
        self.assertEqual(trier(False, b"[1]", False, 720 * 1024, MAINTENANT), ("illisible", None))
        grand = charge(type="file", action="fileDetails", data="x" * (200 * 1024))
        self.assertEqual(trier(False, grand, False, 720 * 1024, MAINTENANT), ("trop_grand", None))
        self.assertEqual(trier(False, grand, True, 720 * 1024, MAINTENANT)[0], "accepte")
        self.assertEqual(trier(False, grand, True, 100 * 1024, MAINTENANT), ("trop_grand", None))
        autre = charge(type="print", data="x" * (200 * 1024))
        self.assertEqual(trier(False, autre, True, 720 * 1024, MAINTENANT), ("illisible", None))


class Bilan(unittest.TestCase):
    def setUp(self):
        self.journal = Mock()
        self.bilan = BilanMqtt(self.journal)

    def codes(self):
        return [appel.args[0] for appel in self.journal.call_args_list]

    def test_aucun_message_conclu_une_seule_fois_apres_le_delai(self):
        self.bilan.abonne(100)
        self.bilan.verifier(100 + DELAI_BILAN_S - 1)
        self.assertEqual(self.codes(), [])
        self.bilan.verifier(100 + DELAI_BILAN_S)
        self.bilan.verifier(100 + 5 * DELAI_BILAN_S)
        self.assertEqual(self.codes(), ["mqtt_aucun_message"])

    def test_messages_tous_ecartes(self):
        self.bilan.abonne(0, refuses=1)
        self.bilan.compter("retenu_ancien")
        self.bilan.compter("illisible")
        self.bilan.verifier(DELAI_BILAN_S)
        self.assertEqual(self.codes(), ["mqtt_abonnement_partiel", "mqtt_premier_message", "mqtt_messages_ecartes"])

    def test_messages_non_reconnus_puis_releve(self):
        self.bilan.abonne(0)
        self.bilan.compter("accepte")
        self.bilan.compter("accepte")
        self.bilan.verifier(DELAI_BILAN_S)
        self.assertEqual(self.codes(), ["mqtt_premier_message", "mqtt_messages_non_reconnus"])
        self.bilan.abonne(500)
        self.bilan.compter("retenu_recent")
        self.bilan.releve()
        self.bilan.releve()
        self.bilan.verifier(500 + DELAI_BILAN_S)
        self.assertEqual(self.codes()[2:], ["mqtt_premier_message", "mqtt_premier_releve"])

    def test_rien_n_est_compte_hors_abonnement(self):
        self.bilan.compter("accepte")
        self.bilan.releve()
        self.bilan.abonne(0)
        self.bilan.arrete()
        self.bilan.verifier(10 * DELAI_BILAN_S)
        self.assertEqual(self.codes(), [])


class Sonde(unittest.IsolatedAsyncioTestCase):
    async def test_issue_de_la_demande(self):
        for reponse, attendu in [({"code": 1, "data": {"msgid": "fictif"}}, ["mqtt_sonde_envoyee"]),
                                 ({"code": 10023}, ["mqtt_sonde_refusee"]), (None, [])]:
            journal = Mock()

            async def envoyer(reponse=reponse):
                return reponse

            await sonder(envoyer, journal)
            self.assertEqual([a.args[0] for a in journal.call_args_list], attendu)
        journal = Mock()

        async def panne():
            raise OSError("fixture-hote-prive")

        await sonder(panne, journal)
        journal.assert_called_once_with("mqtt_sonde_refusee")


if __name__ == "__main__":
    unittest.main()
