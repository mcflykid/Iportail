import time
import unittest
from types import SimpleNamespace
from unittest.mock import AsyncMock, patch

from emplacement_ace import prevol_emplacement
from lecteur import Suivi
from pilotage import envoyer_emplacement
from releves import date

CIBLE = {"id": 13, "model": "Kobra S1", "device_status": 1, "is_printing": 1}
SLOT = {"index": 1, "status": 5, "edit_status": 1, "type": "PETG", "color": [0, 0, 0]}
ACE = {"id": 0, "model_id": 40002, "loaded_slot": -1, "slots": [SLOT]}
DETAIL = {"id": 13, "multi_color_box": [ACE]}
CHOIX = {"emplacement": 2, "profil": "pla-blanc"}


class EmplacementAce(unittest.IsolatedAsyncioTestCase):
    def test_prevol_refuse_un_emplacement_vide_rfid_ou_inconnu(self):
        plan = prevol_emplacement(CHOIX, CIBLE, DETAIL)
        self.assertEqual((plan["emplacement"], plan["matiere"], plan["couleurs"]), (2, "PLA", ["#FFFFFF"]))
        for mode in (0, 2, None):
            boite = {**ACE, "slots": [{**SLOT, "edit_status": mode}]}
            with self.subTest(mode=mode), self.assertRaises(ValueError):
                prevol_emplacement(CHOIX, CIBLE, {**DETAIL, "multi_color_box": [boite]})
        for choix in ({**CHOIX, "profil": "inconnu"}, {**CHOIX, "emplacement": True}, {**CHOIX, "couleur": "#FFFFFF"}):
            with self.subTest(choix=choix), self.assertRaises(ValueError):
                prevol_emplacement(choix, CIBLE, DETAIL)

    async def test_un_post_avec_le_profil_du_serveur(self):
        envoyer = AsyncMock(side_effect=TimeoutError)
        self.assertEqual(await envoyer_emplacement(envoyer, 13, CHOIX), "incertaine")
        envoyer.assert_awaited_once_with({
            "order_id": 1211, "printer_id": 13, "project_id": 0, "ams_info": None, "settings": None,
            "data": {"multi_color_box": [{"id": 0, "slots": [{"index": 1, "type": "PLA", "color": [255, 255, 255]}]}]},
        })

    async def test_rfid_nouveau_et_changement_de_profil_invalident_le_ticket(self):
        suivi = Suivi(None)
        suivi.entetes_pilotage = lambda: {}
        suivi.client = SimpleNamespace(revision=0, _cloud_request_budget=SimpleNamespace(acquire=AsyncMock()))
        suivi.etat, suivi.selection, suivi.cible = "disponible", "a" * 32, (13, None)
        suivi.releves.machine["statut"] = {"valeur": "au_repos"}
        details = AsyncMock(return_value=(CIBLE, DETAIL))
        with (patch.object(suivi, "lire_machine_pour_prevol", details),
              patch("suivi_pilotage.transmettre_emplacement", new_callable=AsyncMock, return_value="acceptee") as envoyer):
            fiche = await suivi.preparer_reglage_ace("modifier-bobine", CHOIX, suivi.selection)
            ordre = {"action": "modifier-bobine", "choix": CHOIX, "imprimante": suivi.selection,
                     "preuve": fiche["preuve"], "expireA": round(time.time() * 1000) + 59_000}
            self.assertEqual(await suivi.executer_reglage_ace({**ordre, "choix": {**CHOIX, "profil": "pla-noir"}}), "rejetee")
            suivi.releves.noter_ace(0, {**ACE, "slots": [{**SLOT, "edit_status": 0}]}, "cloud_mqtt", date())
            self.assertEqual(await suivi.executer_reglage_ace(ordre), "rejetee")
            envoyer.assert_not_awaited()
            suivi.releves.ace.clear()
            self.assertEqual(await suivi.executer_reglage_ace(ordre), "acceptee")
            self.assertEqual(await suivi.executer_reglage_ace(ordre), "rejetee")
            envoyer.assert_awaited_once_with({}, 13, CHOIX)
