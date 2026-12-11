import time
import unittest
from types import SimpleNamespace
from unittest.mock import AsyncMock, Mock, patch

from lecteur import Suivi

from filament_ace import OperationFilament, prevol_filament
from pilotage import envoyer_filament


CIBLE = {"id": 12, "model": "Anycubic Kobra S1", "device_status": 1, "is_printing": 1}
ACE = {"id": 0, "model_id": 40002, "loaded_slot": -1, "drying_status": {"status": 0},
       "slots": [{"index": 1, "edit_status": 1, "type": "PLA", "color": [12, 45, 98]}]}
DETAIL = {"id": 12, "multi_color_box": [ACE], "project": {"id": 9, "print_status": 2}}


def detail(**ace):
    return {**DETAIL, "multi_color_box": [{**ACE, **ace}]}


class FilamentAce(unittest.IsolatedAsyncioTestCase):
    def test_prevol_lie_lemplacement_et_refuse_un_trajet_inconnu(self):
        plan = prevol_filament("charger", 2, CIBLE, DETAIL)
        self.assertEqual((plan["emplacement"], plan["matiere"], plan["couleurs"]), (2, "PLA", ["#0C2D62"]))
        self.assertEqual(prevol_filament("decharger", None, CIBLE, detail(loaded_slot=1))["emplacement"], 2)
        for action, choix, etat in [
            ("charger", 2, detail(loaded_slot=1)),
            ("charger", 2, detail(loaded_slot=None)),
            ("charger", 2, detail(drying_status={"status": 1})),
            ("charger", 2, detail(feed_status={"current_status": 3})),
            ("charger", 1, DETAIL), ("charger", True, DETAIL),
            ("decharger", 2, detail(loaded_slot=1)), ("decharger", None, DETAIL),
        ]:
            with self.subTest(action=action, choix=choix), self.assertRaises(ValueError):
                prevol_filament(action, choix, CIBLE, etat)

    async def test_un_post_et_index_de_retrait_fixe(self):
        for action, choix, index, mode in [("charger", 2, 1, 1), ("decharger", 2, -1, 2)]:
            transmettre = AsyncMock(side_effect=TimeoutError)
            self.assertEqual(await envoyer_filament(transmettre, action, 12, choix), "incertaine")
            transmettre.assert_awaited_once()
            ordre = transmettre.await_args.args[0]
            self.assertEqual(ordre["order_id"], 1208)
            self.assertEqual(ordre["data"], {"multi_color_box": [{"id": 0, "feed_status": {
                "slot_index": index, "type": mode,
            }}]})

    def test_fin_uniquement_apres_rapport_du_boitier_et_du_trajet_attendu(self):
        mouvement = OperationFilament("charger", 2, 10.0)
        def rapport(index=1, boite=0, type_ordre=1, phase=10, charge=1):
            return {"type": "multiColorBox", "action": "feedFilament", "state": "done",
                    "data": {"multi_color_box": [{"id": boite, "loaded_slot": charge,
                             "feed_status": {"slot_index": index, "type": type_ordre, "current_status": phase}}]}}
        for observation, instant in [(rapport(), 9), (rapport(boite=1), 11), (rapport(index=2), 11),
                                     (rapport(type_ordre=2), 11), (rapport(charge=0), 11)]:
            mouvement.observer(observation, instant)
            self.assertEqual(mouvement.phase, "attente")
        mouvement.observer(rapport(phase=3), 12)
        self.assertEqual(mouvement.phase, "en_cours")
        mouvement.observer(rapport(), 13)
        self.assertEqual(mouvement.phase, "termine")


    def test_le_retrait_exige_la_disparition_du_filament_charge(self):
        mouvement = OperationFilament("decharger", 2, 1)
        mouvement.constater_cloud(CIBLE, detail(loaded_slot=1, feed_status={"type": 2, "current_status": 11}), 2)
        self.assertEqual(mouvement.phase, "attente")
        mouvement.constater_cloud(CIBLE, detail(loaded_slot=-1, feed_status={"type": 2, "current_status": 11}), 3)
        self.assertEqual(mouvement.phase, "termine")

    async def test_un_changement_de_bobine_et_un_accuse_perdu_bloquent_le_depart_suivant(self):
        suivi = Suivi(None)
        suivi.entetes_pilotage = lambda: {}
        suivi.client = SimpleNamespace(revision=0, _cloud_request_budget=SimpleNamespace(acquire=AsyncMock()))
        suivi.etat, suivi.selection, suivi.cible = "disponible", "a" * 32, (12, None)
        suivi.releves.machine["statut"] = {"valeur": "au_repos"}
        details = AsyncMock(return_value={"code": 1, "data": DETAIL})
        with (patch("suivi_lancements.lire_stockage", new_callable=AsyncMock, return_value={"code": 1, "data": [CIBLE]}),
              patch("suivi_lancements.lire_details", details),
              patch("suivi_pilotage.transmettre_filament", new_callable=AsyncMock, return_value="incertaine") as envoyer):
            fiche = await suivi.preparer_filament("charger", 2, suivi.selection)
            ordre = {"action": "charger", "choix": 2, "imprimante": suivi.selection, "preuve": fiche["preuve"],
                     "expireA": round(time.time() * 1000) + 59_000}
            details.return_value = {"code": 1, "data": detail(slots=[{**ACE["slots"][0], "color": [0, 0, 0]}])}
            self.assertEqual(await suivi.executer_filament(ordre), "rejetee")
            envoyer.assert_not_awaited()

            details.return_value = {"code": 1, "data": DETAIL}
            suivi.recevoir_mqtt({"type": "status", "action": "workReport", "state": "busy"}, time.monotonic())
            self.assertEqual(await suivi.executer_filament(ordre), "rejetee")
            envoyer.assert_not_awaited()
            suivi.recevoir_mqtt({"type": "status", "action": "workReport", "state": "free"}, time.monotonic())
            self.assertEqual(await suivi.executer_filament(ordre), "incertaine")
            envoyer.assert_awaited_once()
            self.assertEqual(await suivi.executer_filament(ordre), "rejetee")
            self.assertEqual(await suivi.preparer_reglage_ace("secher", imprimante=suivi.selection), {})
            self.assertEqual(suivi.operation_filament().phase, "attente")
            envoyer.assert_awaited_once()

    def test_apres_le_delai_seul_un_repos_explicite_libere_le_verrou_sans_inventer_la_fin(self):
        mouvement = OperationFilament("charger", 2, 1)
        mouvement.constater_cloud(CIBLE, DETAIL, 800)
        self.assertEqual(mouvement.phase, "attente")
        mouvement.constater_cloud(CIBLE, detail(loaded_slot=None), 902)
        self.assertEqual(mouvement.public(903)["phase"], "non_confirme")
        mouvement.constater_cloud(CIBLE, detail(feed_status={"current_status": 3}), 904)
        self.assertTrue(mouvement.verrouille())
        mouvement.constater_cloud(CIBLE, detail(feed_status={"current_status": 0}), 905)
        self.assertEqual(mouvement.public(906)["phase"], "repos_retabli")
        self.assertFalse(mouvement.verrouille())

    async def test_un_429_explicite_ne_conserve_pas_doperation(self):
        from anycubic.http_transport import AnycubicRateLimited

        suivi = Suivi(None)
        suivi.entetes_pilotage = lambda: {}
        budget = SimpleNamespace(acquire=AsyncMock(), defer=Mock())
        suivi.client = SimpleNamespace(revision=0, _cloud_request_budget=budget)
        suivi.etat, suivi.selection, suivi.cible = "disponible", "a" * 32, (12, None)
        suivi.releves.machine["statut"] = {"valeur": "au_repos"}
        with (patch("suivi_lancements.lire_stockage", new_callable=AsyncMock, return_value={"code": 1, "data": [CIBLE]}),
              patch("suivi_lancements.lire_details", new_callable=AsyncMock, return_value={"code": 1, "data": DETAIL}),
              patch("suivi_pilotage.transmettre_filament", new_callable=AsyncMock, side_effect=AnycubicRateLimited(90)) as envoyer):
            fiche = await suivi.preparer_filament("charger", 2, suivi.selection)
            ordre = {"action": "charger", "choix": 2, "imprimante": suivi.selection, "preuve": fiche["preuve"],
                     "expireA": round(time.time() * 1000) + 59_000}
            self.assertEqual(await suivi.executer_filament(ordre), "rejetee")
            envoyer.assert_awaited_once()
            budget.defer.assert_called_once_with(90)
            self.assertIsNone(suivi.operation_filament())
            self.assertIn("preuve", await suivi.preparer_filament("charger", 2, suivi.selection))
