import unittest
from unittest.mock import AsyncMock, patch

from anycubic.http_transport import AnycubicRateLimited
from lecteur import Suivi
from parc import ParcMachines

DATE = "2026-12-01T01:00:00.000Z"
A, B = "a" * 32, "b" * 32


def catalogue(a=0, b=1):
    return {A: {"device_status": a, "is_printing": 1, "key": "cle-fictive-A"},
            B: {"device_status": b, "is_printing": 2, "key": "cle-fictive-B"}}


class Parc(unittest.TestCase):
    def setUp(self):
        self.parc = ParcMachines()

    def test_isolation_et_panne_cloud(self):
        self.parc.noter(catalogue(), DATE, 0)
        lignes, deuxieme = self.parc.public(30, True)["imprimantes"]
        self.assertEqual((lignes["id"], lignes["etat"], lignes["activite"]), (A, "hors_ligne", None))
        self.assertEqual((deuxieme["id"], deuxieme["etat"], deuxieme["activite"]), (B, "en_ligne", "impression"))
        self.assertNotIn("cle-fictive", str(self.parc.public(30, True)))
        self.assertEqual({ligne["etat"] for ligne in self.parc.public(70, False)["imprimantes"]}, {"indisponible"})
        self.assertEqual({ligne["etat"] for ligne in self.parc.public(121, True)["imprimantes"]}, {"ancien"})
        self.assertIsNone(self.parc.public(121, True)["imprimantes"][1]["activite"])

    def test_incident_apres_observations_et_retablissement_concerne(self):
        for t in (0, 60, 120, 180):
            self.parc.noter(catalogue(), DATE, t)
        etat = self.parc.public(185, True)
        self.assertEqual([(e["id"], e["type"]) for e in etat["evenements"]], [(A, "hors_ligne")])
        self.assertTrue(etat["imprimantes"][0]["incident"])
        self.assertFalse(etat["imprimantes"][1]["incident"])
        self.parc.noter(catalogue(a=1), DATE, 240)
        evenements = self.parc.public(250, True)["evenements"]
        self.assertEqual([(e["id"], e["type"]) for e in evenements], [(A, "retour"), (A, "hors_ligne")])
        self.parc.noter({B: catalogue()[B]}, DATE, 300)
        self.assertEqual(self.parc.public(301, True)["evenements"], [])

    def test_le_silence_ne_compte_pas_pour_l_incident(self):
        for t in (0, 60, 260):
            self.parc.noter(catalogue(), DATE, t)
        self.assertEqual(self.parc.public(270, True)["evenements"], [])


class LecteurParc(unittest.IsolatedAsyncioTestCase):
    async def test_un_catalogue_pour_le_parc_et_aucune_selection_implicite(self):
        suivi = Suivi(AsyncMock())
        suivi.compte.token = AsyncMock(return_value="fictif")
        suivi.connecter_mqtt = AsyncMock()
        client = AsyncMock()
        client.revision = 0
        client.lire.return_value = [
            {"id": 21, "model": "Anycubic Kobra S1", **catalogue()[A]},
            {"id": 29, "model": "Anycubic Kobra S1", **catalogue()[B]},
        ]
        with patch("lecteur.PROFIL", "profil_disponible"), patch("lecteur.Client", return_value=client):
            resultat = await suivi.actualiser()
        self.assertEqual(resultat["etat"], "kobra_ambigue")
        self.assertIsNone(resultat["imprimante"])
        self.assertEqual([ligne["etat"] for ligne in resultat["parc"]["imprimantes"]], ["hors_ligne", "en_ligne"])
        self.assertEqual(client.lire.await_count, 1)
        suivi.connecter_mqtt.assert_not_awaited()
        self.assertNotIn("cle-fictive", str(resultat))
        await suivi.reinitialiser_session()
        self.assertEqual((await suivi.actualiser())["parc"]["imprimantes"], [])

    async def test_un_detail_limite_ne_masque_pas_un_catalogue_recu(self):
        suivi = Suivi(AsyncMock())
        suivi.compte.token = AsyncMock(return_value="fictif")
        suivi.connecter_mqtt = AsyncMock()
        client = AsyncMock()
        client.revision = 0
        client.lire.side_effect = [
            [{"id": 21, "model": "Anycubic Kobra S1", **catalogue()[B]}],
            AnycubicRateLimited(120),
        ]
        with patch("lecteur.PROFIL", "profil_disponible"), patch("lecteur.Client", return_value=client):
            resultat = await suivi.actualiser()
        self.assertEqual(resultat["etat"], "echange_limite")
        self.assertEqual(resultat["parc"]["etat"], "disponible")
        self.assertEqual(resultat["parc"]["imprimantes"][0]["etat"], "en_ligne")
        self.assertEqual(client.lire.await_count, 2)
