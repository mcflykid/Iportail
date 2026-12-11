import time
import unittest
from types import SimpleNamespace
from unittest.mock import AsyncMock, patch

from lecteur import Suivi
from pilotage import envoyer_relais
from relais_ace import prevol_relais
from releves import Releves, date


CIBLE = {"id": 12, "model": "Anycubic Kobra S1", "device_status": 1, "is_printing": 1}
ACE = {"id": 0, "model_id": 40002, "auto_feed": "0"}
DETAIL = {"id": 12, "multi_color_box": [ACE], "project": {"id": 96, "print_status": 2}}


class RelaisAce(unittest.IsolatedAsyncioTestCase):
    def test_lecture_et_prevol_exigent_un_etat_explicite(self):
        self.assertEqual(prevol_relais("activer-relais", CIBLE, DETAIL)["modele"], "ACE 2 Pro")
        for boite in ({**ACE, "auto_feed": 2}, {**ACE, "auto_feed": True}, {**ACE, "id": 1},
                      {**ACE, "feed_status": {"current_status": 3}}):
            with self.subTest(boite=boite), self.assertRaises(ValueError):
                prevol_relais("activer-relais", CIBLE, {**DETAIL, "multi_color_box": [boite]})
        releves = Releves()
        releves.noter_ace(0, ACE, "cloud_http", "2026-12-01T10:00:00Z")
        self.assertIs(releves.ace[0]["mesures"]["relais"]["valeur"], False)
        releves.noter_ace(0, {"id": 0}, "cloud_mqtt", "2026-12-01T10:00:01Z")
        self.assertIs(releves.ace[0]["mesures"]["relais"]["valeur"], False)
        releves.noter_ace(0, {"id": 0, "auto_feed": 2}, "cloud_http", "2026-12-01T10:00:02Z")
        self.assertNotIn("relais", releves.ace[0]["mesures"])

    async def test_un_post_au_plus_sur_le_boitier_unique(self):
        envoyer = AsyncMock(side_effect=TimeoutError)
        for action, valeur in (("activer-relais", 1), ("desactiver-relais", 0)):
            envoyer.reset_mock()
            self.assertEqual(await envoyer_relais(envoyer, action, 12), "incertaine")
            envoyer.assert_awaited_once_with({
                "order_id": 1212, "printer_id": 12, "project_id": 0, "ams_info": None, "settings": None,
                "data": {"multi_color_box": [{"id": 0, "auto_feed": valeur}]},
            })

    async def test_le_prevol_rejette_un_changement_ou_un_rejeu(self):
        suivi = Suivi(None)
        suivi.entetes_pilotage = lambda: {}
        suivi.client = SimpleNamespace(revision=0, _cloud_request_budget=SimpleNamespace(acquire=AsyncMock()))
        suivi.etat, suivi.selection, suivi.cible = "disponible", "a" * 32, (12, None)
        suivi.releves.machine["statut"] = {"valeur": "au_repos"}
        details = AsyncMock(return_value={"code": 1, "data": DETAIL})
        with (patch("suivi_lancements.lire_stockage", new_callable=AsyncMock, return_value={"code": 1, "data": [CIBLE]}),
              patch("suivi_lancements.lire_details", details),
              patch("suivi_pilotage.transmettre_relais", new_callable=AsyncMock, return_value="incertaine") as envoyer):
            fiche = await suivi.preparer_reglage_ace("activer-relais", imprimante=suivi.selection)
            ordre = {"action": "activer-relais", "imprimante": suivi.selection, "preuve": fiche["preuve"],
                     "expireA": round(time.time() * 1000) + 59_000}
            suivi.releves.noter_ace(0, {**ACE, "auto_feed": 1}, "cloud_mqtt", date())
            self.assertEqual(await suivi.executer_reglage_ace(ordre), "rejetee")
            envoyer.assert_not_awaited()
            suivi.releves.ace.clear()
            self.assertEqual(await suivi.executer_reglage_ace(ordre), "incertaine")
            self.assertEqual(await suivi.executer_reglage_ace(ordre), "rejetee")
            envoyer.assert_awaited_once_with({}, "activer-relais", 12)
