import unittest
import time
from types import SimpleNamespace
from unittest.mock import AsyncMock, patch

from fichiers_imprimante import FichierImprimante
from lancement_cloud import prevol, prevol_stockage
from pilotage import envoyer_lancement, envoyer_lancement_stockage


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
    async def test_reimpression_relit_la_tache_et_le_gcode_sans_rejouer(self):
        from lecteur import Suivi
        from pilotage import lire_fiche_cloud, lire_stockage

        suivi = Suivi(None)
        choix = "a" * 32
        suivi.client = SimpleNamespace(revision=0, _cloud_request_budget=SimpleNamespace(acquire=AsyncMock()))
        suivi.etat, suivi.selection, suivi.cible = "disponible", choix, (12, None)
        suivi.releves.machine["statut"] = {"valeur": "au_repos"}
        suivi.entetes_pilotage = lambda: {}
        suivi.lire_machine_pour_prevol = AsyncMock(return_value=(CIBLE, DETAIL))
        ref = suivi.memoriser_fiche_historique(7, {"id": 8, "print_status": 2, "gcode_id": 17})
        fiche = {"taskid": 7, "id": 8, "printer_id": 12, "print_status": 2, "gcode_id": 17}

        async def lire(requete, *args, **kwargs):
            if requete is lire_fiche_cloud:
                self.assertEqual(args, (7,))
                return fiche
            self.assertIs(requete, lire_stockage)
            self.assertEqual(kwargs["query"], {"id": "17"})
            return {**GCODE, "name": FICHIER[-1]}

        suivi.lire_cloud_bornee = lire
        plan = await suivi.preparer_lancement_source("reimprimer", ref)
        self.assertEqual(plan["fichier"], FICHIER[-1])
        ordre = {"action": "reimprimer", "imprimante": choix, "reference": ref, "preuve": plan["preuve"],
                 "expireA": round(time.time() * 1000) + 59_000}
        with patch("suivi_lancements.transmettre_lancement", new_callable=AsyncMock, return_value="incertaine") as envoyer:
            fiche["gcode_id"] = 18
            self.assertEqual(await suivi.lancer_cloud(ordre), "rejetee")
            envoyer.assert_not_awaited()
            fiche["gcode_id"] = 17
            self.assertEqual(await suivi.lancer_cloud(ordre), "incertaine")
            self.assertEqual(await suivi.lancer_cloud(ordre), "rejetee")
            envoyer.assert_awaited_once()
            self.assertEqual(envoyer.await_args.args[1:3], (12, 41))

    async def test_stockage_exige_des_metadonnees_compatibles_et_un_envoi_ferme(self):
        cible = FichierImprimante(("Projets",), "cube.gcode", 10, 20)
        rapport = {"state": "done", "data": {"file_details": {
            "filename": "Projets/cube.gcode", "machine_class": 9, "slice_param": GCODE["slice_param"],
        }}}
        plan = prevol_stockage(CIBLE, DETAIL, "usb", cible, rapport)
        self.assertEqual(plan["bobines"], prevol(CIBLE, DETAIL, FICHIER, GCODE)["bobines"])
        for texte in ("Autre/cube.gcode", "cube.gcode"):
            mauvais = {**rapport, "data": {"file_details": {**rapport["data"]["file_details"], "filename": texte}}}
            with self.assertRaises(ValueError):
                prevol_stockage(CIBLE, DETAIL, "usb", cible, mauvais)
        with self.assertRaises(ValueError):
            prevol_stockage(CIBLE, DETAIL, "usb", cible, {"state": "done", "data": {}})
        envoyer = AsyncMock(side_effect=TimeoutError)
        self.assertEqual(await envoyer_lancement_stockage(envoyer, 12, "usb", cible, plan["correspondances"]), "incertaine")
        envoyer.assert_awaited_once()
        corps = envoyer.await_args.args[0]
        self.assertEqual(corps["data"]["filetype"], 2)
        self.assertEqual(corps["data"]["filepath"], "/Projets")
        self.assertEqual(corps["data"]["filename"], "cube.gcode")
        with self.assertRaises(ValueError):
            await envoyer_lancement_stockage(envoyer, 12, "usb", FichierImprimante((), "cube.gcode.3mf", 10, 20), [])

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
        with (patch("suivi_lancements.lire_stockage", source), patch("suivi_lancements.lire_details", details),
              patch("suivi_lancements.transmettre_lancement", new_callable=AsyncMock, return_value="incertaine") as envoyer):
            fiche = await suivi.preparer_lancement_cloud("b" * 32)
            self.assertEqual(fiche["fichier"], FICHIER[-1])
            self.assertEqual(fiche["alertes"], [])
            # Le reste mesuré de la bobine PLA (emplacement 1) est inférieur au besoin du fichier (10 g) :
            # l’avis est consultatif, il ne change ni la preuve ni la possibilité de lancer.
            ligne = {**ACE, "slots": [{**slot, "status": 5, "edit_status": 0, "consumables_percent": 0.5}
                                      if slot["index"] == 0 else slot for slot in ACE["slots"]]}
            suivi.releves.noter_ace(1, ligne, "cloud_http", "2026-12-01T10:00:00.000Z")
            alerte = (await suivi.preparer_lancement_cloud("b" * 32))
            self.assertEqual(alerte["alertes"], [{"code": "filament_insuffisant", "ace": 2, "emplacement": 1,
                                                  "restant_g": 5, "besoin_g": 10, "relais": []}])
            self.assertEqual(alerte["preuve"], fiche["preuve"])
            suivi.releves.ace.clear()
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
