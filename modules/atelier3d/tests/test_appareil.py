import unittest

from commandes_appareil import Axes, ordre_axes
from mise_a_jour import progression
from timelapses import CatalogueVideos


class Appareil(unittest.TestCase):
    def setUp(self):
        self.axes = Axes()
        self.cible = {"id": 7, "model": "Anycubic Kobra S1", "device_status": 1, "is_printing": 1}
        self.detail = {"id": 7, "device_status": 1, "is_printing": 1, "type_function_ids": [67],
                       "fw_version": {"firmware_version": "2.7.2.7"}}

    def ordre(self, action, choix):
        return ordre_axes(self.cible, self.detail, self.axes, action, choix, 10)

    def test_origine_et_course(self):
        self.assertEqual(self.ordre("origine", {"axe": "xyz"})["data"], {"axis": 5, "move_type": 2, "distance": 0})
        choix = {"axe": "x", "sens": 1, "pas": 15}
        with self.assertRaises(ValueError):
            self.ordre("deplacer", choix)
        self.axes.commencer("origine", {"axe": "xyz"})
        self.axes.accuser("exemple")
        self.axes.observer({"type": "axis", "action": "move", "state": "done", "msgid": "autre"}, 8)
        self.assertFalse(self.axes.references)
        self.axes.observer({"type": "axis", "action": "move", "state": "done", "msgid": "exemple"}, 9)
        self.assertEqual(self.axes.references, set("xyz"))
        with self.assertRaises(ValueError):
            self.ordre("deplacer", choix)
        self.axes.observer({"type": "axis", "action": "query", "state": "done",
                            "data": {"coordinates": {"x": 244, "y": 2, "z": 3}}}, 9)
        with self.assertRaises(ValueError):
            self.ordre("deplacer", choix)
        self.assertEqual(self.ordre("deplacer", {**choix, "sens": -1})["data"]["move_type"], 0)
        with self.assertRaises(ValueError):
            ordre_axes(self.cible, self.detail, self.axes, "deplacer", {**choix, "sens": -1}, 80)

    def test_le_catalogue_frais_et_le_detail_concordent_sur_le_repos(self):
        detail = {k:v for k, v in self.detail.items() if k not in ("device_status", "is_printing")}
        ordre = ordre_axes(self.cible, detail, self.axes, "origine", {"axe":"xyz"}, 10)
        self.assertEqual(ordre["order_id"], 201)
        with self.assertRaises(ValueError):
            ordre_axes({**self.cible, "is_printing":None}, detail, self.axes, "origine", {"axe":"xyz"}, 10)

    def test_refus_etats_non_qualifies(self):
        for modif in [{"id": 8}, {"is_printing": 2}, {"type_function_ids": []},
                      {"fw_version": {"firmware_version": "0.0.1"}}, {"fw_version": {}},
                      {"multi_color_box_version": [{"is_updating": True}]},
                      {"multi_color_box": [{"id": 0, "feed_status": {"current_status": 4}}]}]:
            with self.subTest(modif=modif), self.assertRaises(ValueError):
                ordre_axes(self.cible, {**self.detail, **modif}, self.axes, "origine", {"axe": "xyz"}, 10)

    def test_progression_ne_conclut_pas_apres_perte_du_suivi(self):
        self.assertEqual(progression({"is_updating": True, "update_progress": 0})["pourcentage"], 0)
        self.assertEqual(progression({"is_updating": True, "is_downloading": True, "download_progress": 3})["phase"], "telechargement")
        self.assertEqual(progression({})["phase"], "inconnue")
        self.assertIsNone(progression({"is_downloading": True})["pourcentage"])

    def test_timelapses_sans_adresse_et_sans_faux_zero(self):
        galerie = CatalogueVideos()
        self.assertEqual(galerie.page(1, "")["etat"], "indisponible")
        galerie.observer({"type": "file", "action": "listVideo", "state": "done", "data": {"records": [
            {"filename": "Cube.mp4", "size": 0, "url": "https://exemple.invalid/prive"},
            {"filename": "../ailleurs.mp4"}, {"filename": "Autre.mp4"}]}})
        rows = galerie.page(1, "cube")["elements"]
        self.assertEqual(len(rows), 1)
        self.assertEqual(rows[0]["octets"], 0)
        self.assertIsNone(rows[0]["duree_s"])
        self.assertRegex(rows[0]["reference"], r"^[0-9a-f]{32}$")
        self.assertNotIn("url", rows[0])
        self.assertEqual(len(galerie.page(1, "")["elements"]), 2)

    def test_ota_distincte_par_boite_et_perte_de_suivi(self):
        from mise_a_jour import SuiviVersions
        suivi = SuiviVersions()
        suivi.actualiser({"fw_version": {"firmware_version": "1.0.0"},
                          "multi_color_box_version": [{"box_id": 0, "firmware_version": "1.2.3"}]}, 1)
        suivi.observer("ota/multiColorBox/0/report", {"type": "ota", "action": "update", "state": "downloading",
                                              "data": {"progress": 0}}, 10)
        self.assertEqual(suivi.lire(11)[1]["phase"], "telechargement")
        self.assertEqual(suivi.lire(11)[1]["pourcentage"], 0)
        self.assertEqual(suivi.lire(11)[0]["phase"], "inconnue")
        self.assertEqual(suivi.lire(200)[1]["phase"], "inconnue")
        self.assertTrue(suivi.mise_a_jour_en_cours())
        suivi.observer("ota/multiColorBox/0/report", {"type": "ota", "action":"update", "state":"update-success"}, 210)
        self.assertFalse(suivi.mise_a_jour_en_cours())

    def test_reponse_precoce_et_libere_non_confirme(self):
        self.axes.commencer("origine", {"axe": "xy"})
        self.axes.observer({"type": "axis", "action": "move", "state": "done", "msgid": "test"}, 2)
        self.assertFalse(self.axes.references)
        self.axes.accuser("test")
        self.assertEqual(self.axes.references, set("xy"))
        self.axes.commencer("liberer-moteurs", {})
        self.assertFalse(self.axes.references)

    def test_deconnexion_pendant_origine_ne_retablit_pas_le_referencement(self):
        self.axes.commencer("origine", {"axe": "xyz"})
        self.axes.accuser("factice")
        self.axes.deconnecter()
        self.axes.observer({"type": "axis", "action": "move", "state": "done", "msgid": "factice"}, 4)
        self.assertFalse(self.axes.references)

    def test_expiration_sans_rejouer_et_contexte_unique(self):
        self.assertNotEqual(Axes().cle, self.axes.cle)
        self.axes.commencer("origine", {"axe": "xyz"})
        debut = self.axes.debut
        self.axes.accuser("exemple")
        self.axes.verifier_delai(debut + 91)
        self.assertEqual(self.axes.resultat, "incertain")
        self.assertIsNotNone(self.axes.attente)
        self.axes.observer({"type": "status", "action": "workReport", "state": "free"}, debut + 94)
        self.assertFalse(self.axes.references)
        self.assertIsNone(self.axes.attente)

    def test_occupation_externe_invalide_les_coordonnees(self):
        self.axes.references.update("xyz")
        self.axes.position = {"x": 1}
        self.axes.observer({"type": "status", "action": "workReport", "state": "busy"}, 5)
        self.assertFalse(self.axes.references)
        self.assertFalse(self.axes.position)

    def test_lecture_ia_liee_a_la_demande_et_a_la_connexion(self):
        from commandes_appareil import ConsultationIA
        ia = ConsultationIA()
        rapport = {"type": "aiSettings", "action": "query", "state": "done",
                   "data": {"ai_settings": {"status": 3, "sensitivity_level": [0, 2, 1], "notice_type": [0, 2, 0]}}}
        ia.observer(rapport, 1)
        self.assertIsNone(ia.lire(1))
        ia.commencer(2)
        ia.observer(rapport, 5)
        self.assertIsNone(ia.lire(5))
        ia.acceptee = True
        self.assertEqual(ia.lire(5)["amas"], {"active": True, "sensibilite": 2, "reaction": "notifier"})
        self.assertEqual(ia.lire(5)["objets"]["sensibilite"], 0)
        self.assertIsNone(ia.lire(400))
        ia.commencer(400)
        ia.observer(rapport, 431)
        self.assertIsNone(ia.lire(431))

    def test_liberation_externe_invalide_une_origine_en_cours(self):
        self.axes.commencer("origine", {"axe": "xyz"})
        self.axes.accuser("factice")
        self.axes.observer({"type":"axis", "action":"turnOff", "state":"done", "msgid":"ailleurs"}, 3)
        self.axes.observer({"type":"axis", "action":"move", "state":"done", "msgid":"factice"}, 4)
        self.assertFalse(self.axes.references)
        self.assertEqual(self.axes.resultat, "incertain")

    def test_sujets_telemetrie_et_version_annoncee(self):
        from commandes_appareil import route_rapport
        for canal in ("app", "public"):
            sujet = f"anycubic/anycubicCloud/v1/printer/{canal}/200/fixture/ota/multiColorBox/1/report"
            self.assertEqual(route_rapport(sujet, 200, "fixture"), (canal, "ota/multiColorBox/1/report"))
            self.assertIsNone(route_rapport(sujet, 200, "autre"))
        self.assertIsNone(route_rapport(None, 200, "fixture"))
        self.assertIsNone(progression({"firmware_version":"1.0", "target_version":"1.0"})["disponible"])
        self.assertIsNone(progression({"firmware_version":"1.0", "available_version":"1.0"})["disponible"])


class TransmissionAxes(unittest.IsolatedAsyncioTestCase):
    async def test_confirmation_incertaine_bloque_tout_rejeu(self):
        import time
        from types import SimpleNamespace
        from unittest.mock import AsyncMock, patch
        from lecteur import Suivi
        suivi = Suivi(None)
        suivi.cible, suivi.selection, suivi.etat = (7, "fictive"), "a" * 32, "disponible"
        suivi.client = SimpleNamespace(revision=1, _cloud_request_budget=AsyncMock())
        suivi.mqtt_etat = "mqtt_connecte"
        suivi.releves.machine = {"statut": {"valeur": "au_repos"}}
        cible = {"id": 7, "key": "fictive", "device_status": 1, "is_printing": 1, "model": "Kobra S1"}
        detail = {**cible, "type_function_ids": [67], "fw_version": {"firmware_version":"2.7.2.7"}}
        suivi.lire_machine_pour_prevol = AsyncMock(return_value=(cible, detail))
        choix = {"axe": "xyz"}
        plan = await suivi.preparer_axes("origine", choix)
        envoi = {**plan, "choix": choix, "action":"origine", "expireA": round(time.time()*1000)+12000}
        with patch.object(suivi, "entetes_pilotage", return_value={}), patch("pilotage.transmettre_axes", new_callable=AsyncMock) as transmettre:
            transmettre.side_effect = TimeoutError()
            self.assertEqual(await suivi.executer_axes(envoi), "incertaine")
            self.assertEqual(await suivi.executer_axes(envoi), "rejetee")
            transmettre.assert_awaited_once()

    async def test_refus_ia_ne_fabrique_pas_un_accuse(self):
        from types import SimpleNamespace
        from lecteur import Suivi
        from unittest.mock import AsyncMock, patch
        suivi = Suivi(None)
        suivi.cible, suivi.selection = (7, "fictive"), "b" * 32
        suivi.client = SimpleNamespace(_cloud_request_budget=AsyncMock())
        suivi.ia_qualifiee = True
        with (patch.object(suivi, "axes_disponibles", return_value=True),
              patch.object(suivi, "cible_en_ligne", return_value=7),
              patch.object(suivi, "entetes_pilotage", return_value={}),
              patch("pilotage.transmettre_lecture_ia", new_callable=AsyncMock, return_value={"code": 0}) as envoyer):
            self.assertFalse(await suivi.consulter_ia(suivi.selection))
            self.assertFalse(await suivi.consulter_ia(suivi.selection))
            envoyer.assert_awaited_once()

    async def test_la_sonde_ne_confirme_pas_un_refus_cloud(self):
        from bilan_mqtt import sonder
        from unittest.mock import AsyncMock, Mock
        journal = Mock()
        self.assertFalse(await sonder(AsyncMock(return_value={"code": 0}), journal))
        self.assertTrue(await sonder(AsyncMock(return_value={"code": 1}), journal))
        self.assertFalse(await sonder(AsyncMock(side_effect=TimeoutError()), journal))

    async def test_le_transport_refuse_une_temperature_de_sechage_non_qualifiee(self):
        from pilotage import envoyer_sechage
        from unittest.mock import AsyncMock
        transport = AsyncMock()
        with self.assertRaises(ValueError):
            await envoyer_sechage(transport, "secher", 12, 65, 60)
        transport.assert_not_awaited()
