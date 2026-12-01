import unittest
from unittest.mock import AsyncMock

from lancement_cloud import prevol
from pilotage import envoyer_lancement


CIBLE = {"id": 12, "model": "Anycubic Kobra S1", "device_status": 1, "is_printing": 1, "machine_type": 9}
FICHIER = (41, 17, 0, "cube.gcode")
GCODE = {"file_id": 41, "gcode_id": 17, "machine_class": 9, "slice_param": {"paint_infos": [
    {"paint_index": 1, "material_type": "PETG", "filament_used": 20, "paint_color": [1, 2, 3]},
    {"paint_index": 0, "material_type": "PLA", "filament_used": 10, "paint_color": [2, 3, 4]},
]}}
ACE = {"id": 1, "model_id": 40002, "slots": [
    {"index": 2, "type": "PETG", "color": [1, 2, 3], "edit_status": 1},
    {"index": 0, "type": "PLA", "color": [2, 3, 4], "edit_status": 1},
    {"index": 1, "edit_status": 2}, {"index": 3, "edit_status": 2},
]}
DETAIL = {"id": 12, "multi_color_box": [ACE], "project": {"print_status": 2}}


class LancementCloud(unittest.IsolatedAsyncioTestCase):
    def test_prevol_lie_les_identites_et_la_correspondance_ace(self):
        plan = prevol(CIBLE, DETAIL, FICHIER, GCODE)
        self.assertEqual(plan["bobines"], ["ACE 2 · emplacement 1 · PLA", "ACE 2 · emplacement 3 · PETG"])
        self.assertEqual([(x["paint_index"], x["ams_index"]) for x in plan["correspondances"]], [(0, 4), (1, 6)])
        for cible, detail, fichier, gcode in [
            ({**CIBLE, "is_printing": 2}, DETAIL, FICHIER, GCODE),
            (CIBLE, {**DETAIL, "id": 13}, FICHIER, GCODE),
            (CIBLE, {**DETAIL, "project": {"print_status": 1}}, FICHIER, GCODE),
            (CIBLE, {**DETAIL, "multi_color_box": None}, FICHIER, GCODE),
            (CIBLE, DETAIL, FICHIER, {**GCODE, "file_id": 99}),
            (CIBLE, DETAIL, FICHIER, {**GCODE, "machine_class": 99}),
            (CIBLE, DETAIL, (*FICHIER[:3], "image.3mf"), GCODE),
        ]:
            with self.assertRaises(ValueError):
                prevol(cible, detail, fichier, gcode)

    def test_bobine_ambigue_ou_retiree_refusee(self):
        for slot in [{"index": 1, "type": "PETG", "color": [1, 2, 3], "edit_status": 1},
                     {"index": 2, "type": "PETG", "color": [1, 2, 3], "edit_status": 2}]:
            slots = [item for item in ACE["slots"] if item["index"] != slot["index"]] + [slot]
            with self.assertRaises(ValueError):
                prevol(CIBLE, {**DETAIL, "multi_color_box": [{**ACE, "slots": slots}]}, FICHIER, GCODE)

    async def test_un_post_au_plus_et_conservation_du_fichier(self):
        ordre = AsyncMock(side_effect=TimeoutError)
        plan = prevol(CIBLE, DETAIL, FICHIER, GCODE)
        self.assertEqual(await envoyer_lancement(ordre, 12, 41, plan["correspondances"]), "incertaine")
        ordre.assert_awaited_once()
        envoi = ordre.await_args.args[0]
        self.assertEqual((envoi["order_id"], envoi["printer_id"], envoi["project_id"]), (1, 12, 0))
        self.assertEqual(envoi["data"]["file_id"], 41)
        self.assertEqual(envoi["data"]["is_delete_file"], 0)

    async def test_un_changement_de_bobine_ou_compte_invalide_la_preuve(self):
        import time
        from types import SimpleNamespace
        from unittest.mock import patch

        from fichiers_cloud import BibliothequeCloud
        from lecteur import Suivi
        from pilotage import API_ENDPOINT

        suivi = Suivi(None)
        suivi.entetes_pilotage = lambda: {}
        suivi.client = SimpleNamespace(revision=0, _cloud_request_budget=SimpleNamespace(acquire=AsyncMock()))
        suivi.etat, suivi.selection, suivi.cible = "disponible", "a" * 32, (12, None)
        suivi.releves.machine["statut"] = {"valeur": "au_repos"}
        bibliotheque = BibliothequeCloud(b"x" * 32)
        bibliotheque.catalogue.refs_fichiers["b" * 32] = FICHIER
        suivi.bibliotheque_cloud = ((suivi.client, 0), bibliotheque)
        source = AsyncMock(side_effect=lambda _, endpoint, **kw: {
            "code": 1, "data": GCODE if endpoint == API_ENDPOINT.project_gcode_info_fdm else [CIBLE],
        })
        details = AsyncMock(return_value={"code": 1, "data": DETAIL})
        with (patch("lecteur.lire_stockage", source), patch("lecteur.lire_details", details),
              patch("lecteur.transmettre_lancement", new_callable=AsyncMock, return_value="incertaine") as envoyer):
            fiche = await suivi.preparer_lancement_cloud("b" * 32)
            self.assertEqual(fiche["fichier"], FICHIER[-1])
            ordre = {"action": "lancer", "imprimante": suivi.selection, "reference": "b" * 32,
                     "preuve": fiche["preuve"], "expireA": round(time.time() * 1000) + 59_000}

            suivi.client.revision = 1
            self.assertEqual(await suivi.lancer_cloud(ordre), "rejetee")
            suivi.client.revision = 0
            modifie = [{**slot, "color": [9, 9, 9]} if slot["index"] == 2 else slot for slot in ACE["slots"]]
            details.return_value = {"code": 1, "data": {**DETAIL, "multi_color_box": [{**ACE, "slots": modifie}]}}
            self.assertEqual(await suivi.lancer_cloud(ordre), "rejetee")
            envoyer.assert_not_awaited()

            details.return_value = {"code": 1, "data": DETAIL}
            self.assertEqual(await suivi.lancer_cloud(ordre), "incertaine")
            envoyer.assert_awaited_once()
            self.assertEqual(await suivi.lancer_cloud(ordre), "rejetee")
            envoyer.assert_awaited_once()
