import asyncio
import base64
import time
import unittest
from types import SimpleNamespace
from unittest.mock import AsyncMock, patch

from apercu_impression import HOTE_APERCU, lire_png, url_apercu
from anycubic_cloud_api.const.api_endpoints import API_ENDPOINT
from lecteur import Suivi
from pilotage import lire_fiche_cloud, lire_stockage
from releves import Releves


class ImpressionActive(unittest.IsolatedAsyncioTestCase):
    def suivi_usb(self):
        suivi = Suivi(None)
        suivi.etat, suivi.selection, suivi.client = "disponible", "a" * 32, SimpleNamespace(revision=0)
        suivi.cible = (3,)
        suivi.imprimantes = {suivi.selection: {"device_status": 1}}
        suivi.releves.cloud({"device_status": 1, "is_printing": 2}, {
            "project": {"id": 7, "print_status": 1, "gcode_name": "essais/cube.gcode", "source": "udisk"},
        })
        return suivi

    async def test_apercu_depuis_le_gcode_du_projet_meme_si_la_fiche_est_indisponible(self):
        suivi = self.suivi_usb()
        suivi.releves.cloud({"device_status": 1, "is_printing": 2}, {
            "project": {"id": 8, "print_status": 1, "source": "cloud", "gcode_id": "17"},
        })
        ref = suivi.reference_apercu()
        url = f"https://{HOTE_APERCU}/image/cube.png"

        async def lire(requete, *args, contexte_valide, **kwargs):
            self.assertTrue(contexte_valide())
            if requete is lire_fiche_cloud:
                raise ValueError("Fiche fictive indisponible")
            self.assertIs(requete, lire_stockage)
            self.assertEqual(args, (API_ENDPOINT.project_gcode_info_fdm,))
            self.assertEqual(kwargs, {"query": {"id": "17"}})
            return {"gcode_id": 17, "image_id": "image/cube.png"}

        suivi.lire_cloud_bornee = AsyncMock(side_effect=lire)
        suivi.demander_stockage_imprimante = AsyncMock()
        with patch("suivi_historique.telecharger_apercu", new_callable=AsyncMock, return_value=b"image") as telecharger:
            self.assertEqual(await suivi.lire_apercu(ref, interroger_machine=False), ("png", b"image"))
            telecharger.assert_awaited_once_with(url)
        suivi.demander_stockage_imprimante.assert_not_awaited()

    async def test_apercu_depuis_le_gcode_dune_fiche_associee_seulement_si_le_fichier_correspond(self):
        suivi = self.suivi_usb()
        ref = suivi.reference_apercu()
        fiche = {"task_id": 7, "printer_id": 3, "gcode_id": 17}
        autre = {"gcode_id": 18, "image_id": "image/autre.png"}
        fichier = {"gcode_id": 17, "image_id": "image/cube.png"}
        with patch("suivi_historique.telecharger_apercu", new_callable=AsyncMock, return_value=b"image") as telecharger:
            suivi.lire_cloud_bornee = AsyncMock(side_effect=[{**fiche, "printer_id": 4}])
            self.assertIsNone(await suivi.lire_apercu(ref, interroger_machine=False))
            suivi.lire_cloud_bornee.assert_awaited_once()
            suivi.cache_apercu = None
            suivi.lire_cloud_bornee = AsyncMock(side_effect=[fiche, autre])
            self.assertIsNone(await suivi.lire_apercu(ref, interroger_machine=False))
            self.assertEqual(suivi.lire_cloud_bornee.await_count, 2)
            telecharger.assert_not_awaited()
            suivi.cache_apercu = None
            suivi.lire_cloud_bornee = AsyncMock(side_effect=[fiche, fichier])
            self.assertEqual(await suivi.lire_apercu(ref, interroger_machine=False), ("png", b"image"))
            telecharger.assert_awaited_once_with(f"https://{HOTE_APERCU}/image/cube.png")

    async def test_un_gcode_modifie_invalide_la_reponse_en_cours(self):
        suivi = self.suivi_usb()
        machine = {"device_status": 1, "is_printing": 2}
        suivi.releves.cloud(machine, {"project": {"id": 7, "print_status": 1, "gcode_id": 17}})
        ref = suivi.reference_apercu()

        async def lire(requete, *args, **kwargs):
            if requete is lire_fiche_cloud:
                return {"task_id": 7, "printer_id": 3}
            suivi.releves.cloud(machine, {"project": {"id": 7, "print_status": 1, "gcode_id": 18}})
            return {"gcode_id": 17, "image_id": "image/cube.png"}

        suivi.lire_cloud_bornee = AsyncMock(side_effect=lire)
        with patch("suivi_historique.telecharger_apercu", new_callable=AsyncMock) as telecharger:
            self.assertIsNone(await suivi.lire_apercu(ref, interroger_machine=False))
            telecharger.assert_not_awaited()
        self.assertNotEqual(suivi.reference_apercu(), ref)
        self.assertIsNone(suivi.cache_apercu)

    async def test_un_detail_cloud_lent_ne_bloque_pas_actualiser_et_une_autre_cible_invalide_image(self):
        suivi = self.suivi_usb()
        suivi.prochaine = time.monotonic() + 60
        ref = suivi.reference_apercu()
        commence, repondre = asyncio.Event(), asyncio.Event()

        async def detail(*args, **kwargs):
            commence.set()
            await repondre.wait()
            return {"task_id": 7, "printer_id": 3, "image_id": "image/cube.png"}

        suivi.lire_cloud_bornee = AsyncMock(side_effect=detail)
        with patch("suivi_historique.telecharger_apercu", new_callable=AsyncMock, return_value=b"image") as telecharger:
            apercu = asyncio.create_task(suivi.lire_apercu(ref))
            try:
                await asyncio.wait_for(commence.wait(), 1)
                etat = await asyncio.wait_for(suivi.actualiser(), 1)
                self.assertEqual(etat["apercu_impression"], ref)
                self.assertFalse(apercu.done())
                suivi.cible = (4,)
            finally:
                repondre.set()
                image = await apercu
            self.assertIsNone(image)
            telecharger.assert_not_awaited()

    async def test_une_connexion_mqtt_relance_apercu_usb_avant_expiration_du_cache(self):
        suivi = self.suivi_usb()
        suivi.lire_cloud_bornee = AsyncMock(return_value={})
        png = base64.b64decode("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAIAAACQd1PeAAAADElEQVR4nGP4z8AAAAMBAQDJ/pLvAAAAAElFTkSuQmCC")
        suivi.demander_stockage_imprimante = AsyncMock(return_value={"state": "done", "data": {
            "file_details": {"png_image": base64.b64encode(png).decode()},
        }})
        ref = suivi.reference_apercu()
        suivi.mqtt_etat = "mqtt_connexion"
        self.assertIsNone(await suivi.lire_apercu(ref))
        self.assertIsNone(await suivi.lire_apercu(ref))
        suivi.lire_cloud_bornee.assert_awaited_once()
        suivi.demander_stockage_imprimante.assert_not_awaited()

        suivi.mqtt, suivi.mqtt_etat = object(), "mqtt_connecte"
        self.assertIsNone(await suivi.lire_apercu(ref, interroger_machine=False))
        suivi.demander_stockage_imprimante.assert_not_awaited()
        self.assertEqual(await suivi.lire_apercu(ref, interroger_machine=True), ("png", png))
        contexte = suivi.contexte_stockage_imprimante()
        suivi.demander_stockage_imprimante.assert_awaited_once_with(contexte, "apercu", "usb", ("essais",), "cube.gcode")
        suivi.mqtt_etat = "mqtt_connexion"
        self.assertEqual(await suivi.lire_apercu(ref), ("png", png))
        self.assertEqual(suivi.lire_cloud_bornee.await_count, 2)

    def test_le_detail_http_remplace_la_case_mqtt_apres_quinze_minutes_sans_releve(self):
        heure = ["2026-11-30T12:00:00Z"]
        r = Releves(lambda: heure[0])
        machine = {"device_status": 1, "is_printing": 2}
        detail = {"project": {"id": 7, "print_status": 1}, "multi_color_box": [{"id": 0, "loaded_slot": -1}]}
        r.cloud(machine, detail)
        r.mqtt({"type": "multiColorBox", "action": "autoUpdateInfo", "state": "done",
                "data": {"id": 0, "loaded_slot": 0}})
        heure[0] = "2026-11-30T12:00:30Z"
        r.cloud(machine, detail)
        self.assertEqual(r.ace[0]["mesures"]["emplacement_charge"]["valeur"], 1)

        heure[0] = "2026-11-30T12:15:00Z"
        r.cloud(machine, detail)
        mesure = r.public()["ace"]["boitiers"][0]["mesures"]["emplacement_charge"]
        self.assertEqual(mesure, {"valeur": 0, "source": "cloud_http", "horodatage": heure[0]})
        self.assertEqual(r.tache, 7)

    def test_suivi_et_chronologie_appartiennent_a_une_seule_tache(self):
        heure = ["2026-11-30T12:00:00Z"]
        r = Releves(lambda: heure[0])
        machine = {"device_status": 1, "is_printing": 2}
        r.cloud(machine, {"project": {"id": 7, "gcode_name": "<cube>.gcode", "remain_time": 10,
                                     "print_time": 0, "print_status": 6}})
        self.assertEqual(r.machine["fichier_actif"]["valeur"], "<cube>.gcode")
        self.assertEqual(r.machine["temps_ecoule_min"]["valeur"], 0)
        self.assertEqual(r.machine["fin_estimee"]["valeur"], "2026-11-30T12:10:00Z")
        heure[0] = "2026-11-30T12:01:00Z"
        r.mqtt({"type": "print", "action": "start", "state": "printing",
                "data": {"taskid": 7, "print_time": 1, "remain_time": 7}})
        self.assertEqual(r.machine["fin_estimee"]["valeur"], "2026-11-30T12:08:00Z")
        self.assertEqual([ligne["valeur"] for ligne in r.public()["chronologie_impression"]], ["prechauffage", "en_cours"])
        r.mqtt({"type": "print", "action": "pause", "state": "paused", "data": {"taskid": 7}})
        self.assertNotIn("fin_estimee", r.machine)
        r.mqtt({"type": "print", "action": "resume", "state": "resumed", "data": {"taskid": 7}})
        self.assertNotIn("fin_estimee", r.machine)
        heure[0] = "2026-11-30T12:02:00Z"
        r.cloud(machine, {"project": {"id": 8, "print_status": 1}})
        r.mqtt({"type": "print", "action": "start", "state": "printing",
                "data": {"taskid": 7, "print_time": 2, "remain_time": 1}})
        self.assertNotIn("fichier_actif", r.machine)
        self.assertNotIn("fin_estimee", r.machine)
        self.assertEqual([ligne["valeur"] for ligne in r.public()["chronologie_impression"]], ["en_cours"])

    def test_seul_le_stockage_documente_est_admis(self):
        self.assertEqual(url_apercu({"slice_param": '{"image_id":"image/cube.png"}'}),
                         f"https://{HOTE_APERCU}/image/cube.png")
        for img in ["http://" + HOTE_APERCU + "/a.png", "https://" + HOTE_APERCU + ".invalid/a.png",
                    f"https://user@{HOTE_APERCU}/a.png", f"https://{HOTE_APERCU}:123/a.png",
                    "https://127.0.0.1/a.png", f"https://{HOTE_APERCU}/a.svg"]:
            with self.subTest(img=img):
                self.assertIsNone(url_apercu({"img": img}))

    async def test_flux_png_borne_et_non_redirige(self):
        class Contenu:
            def __init__(self, morceaux):
                self.morceaux = morceaux

            async def iter_chunked(self, _):
                for bloc in self.morceaux:
                    yield bloc

        png = base64.b64decode("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAIAAACQd1PeAAAADElEQVR4nGP4z8AAAAMBAQDJ/pLvAAAAAElFTkSuQmCC")
        rep = SimpleNamespace(status=200, content_type="image/png", content=Contenu([png]))
        self.assertEqual(await lire_png(rep), png)
        for etat, mime, morceaux in [(302, "image/png", [png]), (200, "image/svg+xml", [png]),
                                     (200, "image/png", [b"<svg>"]), (200, "image/png", [png, b"x" * 530_000])]:
            self.assertIsNone(await lire_png(SimpleNamespace(status=etat, content_type=mime, content=Contenu(morceaux))))


    async def test_reference_de_tache_rejetee_si_la_selection_change_pendant_le_telechargement(self):
        suivi = Suivi(None)
        suivi.etat, suivi.selection, suivi.client = "disponible", "a" * 32, SimpleNamespace(revision=0)
        suivi.releves.tache = 7
        suivi.releves.apercu_impression = f"https://{HOTE_APERCU}/image/cube.png?option=fictive"
        ref = suivi.reference_apercu()

        async def changer_de_tache(_):
            suivi.releves.tache = 8
            return b"fictif"

        with patch("suivi_historique.telecharger_apercu", new_callable=AsyncMock, side_effect=changer_de_tache) as telecharger:
            self.assertIsNone(await suivi.lire_apercu("b" * 32))
            telecharger.assert_not_awaited()
            self.assertIsNone(await suivi.lire_apercu(ref))
            telecharger.assert_awaited_once()
            self.assertIsNone(await suivi.lire_apercu(ref))
            self.assertNotEqual(suivi.reference_apercu(), ref)
            self.assertNotIn("option", str(suivi.releves.public()))

    def test_le_cloud_necrase_pas_la_case_mqtt_pendant_la_meme_tache(self):
        heure = ["2026-11-30T12:00:00Z"]
        r = Releves(lambda: heure[0])
        machine = {"device_status": 1, "is_printing": 2}

        def cloud(tache):
            r.cloud(machine, {"project": {"id": tache, "print_status": 1, "progress": 9},
                              "multi_color_box": [{"id": 0, "loaded_slot": "-1",
                                                  "slots": [{"index": n, "status": 1} for n in range(4)]},
                                                 {"id": 1, "loaded_slot": -1}]})

        def mqtt(index):
            r.mqtt({"type": "multiColorBox", "action": "autoUpdateInfo", "state": "done",
                    "data": {"id": 0, "loaded_slot": index}})

        cloud(7)
        mqtt(0)
        heure[0] = "2026-11-30T12:00:30Z"
        cloud(7)
        self.assertEqual(len(r.ace[0]["emplacements"]), 4)
        self.assertEqual(r.ace[0]["mesures"]["emplacement_charge"]["valeur"], 1)
        self.assertEqual(r.ace[1]["mesures"]["emplacement_charge"]["valeur"], 0)
        mqtt(-1)
        self.assertEqual(r.ace[0]["mesures"]["emplacement_charge"]["valeur"], 0)
        mqtt(2)
        cloud(8)
        self.assertEqual(r.ace[0]["mesures"]["emplacement_charge"]["valeur"], 0)

    async def test_apercu_actif_dans_le_detail_cloud_ou_le_fichier_exact_sur_usb(self):
        suivi = Suivi(None)
        suivi.etat, suivi.selection, suivi.client = "disponible", "a" * 32, SimpleNamespace(revision=0)
        suivi.cible = (3,)
        suivi.releves.cloud({"device_status": 1, "is_printing": 2},
                            {"project": {"id": 7, "taskid": 11, "print_status": 1,
                                         "gcode_name": "essais/cube.gcode", "source": "udisk"}})
        suivi.releves.mqtt({"type": "print", "action": "start", "state": "printing",
                            "data": {"taskid": 7, "progress": 9, "filename": "essais/cube.gcode"}})
        ref = suivi.reference_apercu()
        self.assertIsNotNone(ref)
        png = base64.b64decode("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAIAAACQd1PeAAAADElEQVR4nGP4z8AAAAMBAQDJ/pLvAAAAAElFTkSuQmCC")
        suivi.lire_cloud_bornee = AsyncMock(return_value={"task_id": 11, "printer_id": 3,
                                                         "thumbnail": f"https://{HOTE_APERCU}/image/cube.png"})
        suivi.entetes_pilotage = lambda: {}
        suivi.imprimantes = {suivi.selection: {"device_status": 1}}
        suivi.mqtt, suivi.mqtt_etat = object(), "mqtt_connecte"
        suivi.client._cloud_request_budget = SimpleNamespace(acquire=AsyncMock())

        async def envoyer(_, ordre):
            self.assertEqual(ordre, {"order_id": 1239, "printer_id": 3, "project_id": 0,
                                     "data": {"root": "udisk", "filename": "essais/cube.gcode", "plate_index": 0}})
            rapport = {"type": "file", "action": "fileDetails", "state": "done",
                       "data": {"file_details": {"png_image": base64.b64encode(png).decode()}}}
            suivi.recevoir_mqtt({**rapport, "msgid": "hors-demande", "data": {}}, 1)
            suivi.recevoir_mqtt({**rapport, "msgid": "reponse-fictive"}, 1)
            return {"code": 1, "data": {"msgid": "reponse-fictive"}}

        with (patch("suivi_historique.telecharger_apercu", new_callable=AsyncMock, return_value=png),
              patch("suivi_fichiers.transmettre_stockage_imprimante", side_effect=envoyer) as transmettre):
            self.assertEqual(await suivi.lire_apercu(ref), ("png", png))
            self.assertEqual(suivi.lire_cloud_bornee.await_args.args[-1], 11)
            transmettre.assert_not_awaited()

        suivi.cache_apercu = None
        suivi.lire_cloud_bornee.return_value = {"task_id": 13, "printer_id": 3, "img": f"https://{HOTE_APERCU}/image/autre.png"}
        with (patch("suivi_historique.telecharger_apercu", new_callable=AsyncMock) as telecharger,
              patch("suivi_fichiers.transmettre_stockage_imprimante", side_effect=envoyer) as transmettre):
            self.assertEqual(await suivi.lire_apercu(ref), ("png", png))
            self.assertEqual(await suivi.lire_apercu(ref), ("png", png))
            transmettre.assert_awaited_once()
            telecharger.assert_not_awaited()

        suivi.cache_apercu = None

        async def changer_tache(*args):
            reponse = await envoyer(*args)
            suivi.releves.effacer_impression()
            return reponse

        with patch("suivi_fichiers.transmettre_stockage_imprimante", side_effect=changer_tache):
            self.assertIsNone(await suivi.lire_apercu(ref))
