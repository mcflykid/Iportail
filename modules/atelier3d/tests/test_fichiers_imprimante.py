import asyncio
import base64
import unittest
from types import SimpleNamespace
from unittest.mock import AsyncMock, patch

from fichiers_imprimante import CatalogueImprimante, RapportsFichiers, decoder_apercu, ordre_fichier
from lecteur import Suivi


class FichiersImprimante(unittest.IsolatedAsyncioTestCase):
    def test_apercu_filtre_le_format_et_les_dimensions(self):
        image = bytes.fromhex("89504e470d0a1a0a0000000d494844520000000100000001080200000000000000")
        for contenu, attendu in [(image, ("png", image)), (image[:16] + b"\0\0\x04\x01" + image[20:], None),
                                 (b"<svg><script>fictif</script></svg>", None)]:
            rapport = {"state": "done", "data": {"file_details": {"thumbnail": base64.b64encode(contenu).decode()}}}
            self.assertEqual(decoder_apercu(rapport), attendu)

    def test_les_ordres_utilisent_les_codes_et_les_chemins_fermes(self):
        codes = (
            ("lire", "interne", None, 103, "listLocal", {"path": "Projets"}),
            ("lire", "usb", None, 101, "listUdisk", {"path": "Projets"}),
            ("apercu", "usb", "Cube.gcode", 1239, "fileDetails",
             {"root": "udisk", "filename": "Projets/Cube.gcode", "plate_index": 0}),
            ("supprimer", "usb", "Cube.gcode", 102, "deleteUdisk",
             {"path": "Projets", "filename": "Cube.gcode", "filetype": -1}),
            ("supprimer", "interne", "Cube.gcode", 104, "deleteLocal",
             {"path": "Projets", "filename": "Cube.gcode", "filetype": -1}),
        )
        for action, source, nom, code, rapport, donnees in codes:
            with self.subTest(action=action, source=source):
                self.assertEqual(ordre_fichier(action, source, ("Projets",), nom), (code, rapport, donnees))
        for contient in (("..",), ("a:b",), ("\\",), ("a/b",)):
            with self.assertRaises(ValueError):
                ordre_fichier("lire", "usb", contient)
        with self.assertRaises(ValueError):
            ordre_fichier("gcode", "usb", (), "Cube.gcode")
        with self.assertRaises(ValueError):
            ordre_fichier("supprimer", "usb", (), "../Cube.gcode")

    async def test_la_reponse_precoce_exige_action_identifiant_et_connexion(self):
        rapports = RapportsFichiers()
        connexion = object()
        preuve = {"type": "file", "action": "listUdisk", "msgid": "42", "state": "done"}

        async def envoyer():
            rapports.recevoir(connexion, {**preuve, "action": "listLocal"})
            rapports.recevoir(object(), preuve)
            rapports.recevoir(connexion, {**preuve, "msgid": "43"})
            rapports.recevoir(connexion, preuve)
            return 42

        self.assertEqual(await rapports.demander(connexion, "listUdisk", envoyer), preuve)
        with self.assertRaises(TimeoutError):
            await rapports.demander(connexion, "listUdisk", lambda: asyncio.sleep(0, result=42), delai=.01)

    async def test_couper_annule_la_demande_et_ecarte_les_rapports_anterieurs(self):
        rapports = RapportsFichiers()
        connexion = object()
        envoi = asyncio.Event()

        async def envoyer():
            envoi.set()
            return "42"

        attente = asyncio.create_task(rapports.demander(connexion, "listLocal", envoyer))
        await envoi.wait()
        rapports.couper()
        with self.assertRaises(ValueError):
            await attente

    def test_le_catalogue_confine_les_references_a_la_source_et_au_dossier(self):
        catalogue = CatalogueImprimante(b"cle-fictive")
        donnees = [
            {"filename": "Projets", "is_dir": True},
            {"filename": "Cube.gcode", "is_dir": False, "size": 0},
            {"filename": "../ailleurs.gcode", "is_dir": False},
            {"filename": "duplique.gcode", "is_dir": False, "size": 16},
            {"filename": "duplique.gcode", "is_dir": True},
        ]
        vue = catalogue.projeter("usb", (), donnees)
        self.assertEqual([ligne["nom"] for ligne in vue], ["Projets", "Cube.gcode"])
        self.assertEqual(vue[1]["octets"], 0)
        ref = vue[0]["reference"]
        self.assertEqual(catalogue.dossier("usb", ref), ("Projets",))
        self.assertIsNone(catalogue.dossier("interne", ref))
        self.assertIsNone(catalogue.dossier("usb", vue[1]["reference"]))
        self.assertIsNone(catalogue.fichier("interne", vue[1]["reference"]))
        catalogue.projeter("usb", (), [])
        self.assertIsNone(catalogue.dossier("usb", ref))
        self.assertIsNone(catalogue.fichier("usb", vue[1]["reference"]))

    def test_date_extreme_est_masquee_sans_modifier_le_timestamp_interne(self):
        catalogue = CatalogueImprimante(b"cle-fictive")
        entree = {"filename": "Cube.gcode", "is_dir": False, "timestamp": 2**53 - 1}
        vue = catalogue.projeter("interne", (), [entree])[0]
        self.assertIsNone(vue["ajoute_le"])
        self.assertEqual(catalogue.fichier("interne", vue["reference"]).ajoute, 2**53 - 1)

    async def test_le_lecteur_demande_le_dossier_usb_sans_transmettre_sa_reference(self):
        suivi = Suivi(None)
        suivi.etat = "disponible"
        suivi.selection = "a" * 32
        suivi.imprimantes = {suivi.selection: {"device_status": 1}}
        suivi.cible = (7,)
        suivi.mqtt_etat = "mqtt_connecte"
        suivi.mqtt = object()
        suivi.client = SimpleNamespace(revision=0, _cloud_request_budget=SimpleNamespace(acquire=AsyncMock()))
        suivi.entetes_pilotage = lambda: {}
        donnees = [{"filename": "Projets", "is_dir": True}]

        async def envoyer(entetes, ordre):
            self.assertEqual(entetes, {})
            self.assertEqual(ordre, {"order_id": 101, "printer_id": 7, "project_id": 0, "data": {"path": "/"}})
            suivi.recevoir_mqtt({"type": "file", "action": "listUdisk", "state": "done",
                                 "msgid": "42", "data": {"records": donnees}}, 0)
            return {"code": 1, "data": {"msgid": "42"}}

        with patch("suivi_fichiers.transmettre_stockage_imprimante", side_effect=envoyer):
            vue = await suivi.lire_stockage_imprimante("usb", "racine")
        self.assertEqual(vue["etat"], "disponible")
        self.assertEqual(vue["entrees"][0]["nom"], "Projets")
        self.assertNotIn("path", vue["entrees"][0])
        self.assertEqual((await suivi.lire_stockage_imprimante("interne", vue["entrees"][0]["reference"]))["etat"],
                         "dossier_indisponible")

    async def test_get_cache_ne_declenche_ni_liste_mqtt_ni_apercu_mqtt(self):
        suivi = Suivi(None)
        ligne = {"filename": "Cube.gcode", "is_dir": False, "size": 12, "timestamp": 1,
                 "estimated_time_s": 120}
        fichier = suivi.catalogue_imprimante.projeter("interne", (), [ligne])[0]
        suivi.catalogue_imprimante.noter_apercu(fichier["reference"], ("png", b"PNG fictif"))
        with patch("suivi_fichiers.transmettre_stockage_imprimante", new_callable=AsyncMock) as transport:
            liste = await suivi.lire_cache_stockage_imprimante("interne", "racine", "cube", "duree")
            apercu = await suivi.lire_cache_apercu_imprimante("interne", fichier["reference"])
            self.assertEqual(liste["entrees"][0]["duree_estimee"], 2)
            self.assertEqual(apercu, ("png", b"PNG fictif"))
            self.assertIsNone(await suivi.lire_cache_apercu_imprimante("usb", fichier["reference"]))
            transport.assert_not_awaited()

    async def test_connexion_perdue_pendant_la_cadence_bloque_le_depart(self):
        suivi = Suivi(None)
        connexion = object()

        async def changer_connexion():
            suivi.contexte_stockage_imprimante = lambda: None

        client = SimpleNamespace(_cloud_request_budget=SimpleNamespace(acquire=changer_connexion))
        contexte = (client, 0, connexion, 7, suivi.catalogue_imprimante)
        suivi.contexte_stockage_imprimante = lambda: contexte
        suivi.lancement_disponible = lambda: True
        suivi.client = client
        suivi.entetes_pilotage = lambda: {}
        with patch("suivi_fichiers.transmettre_stockage_imprimante", new_callable=AsyncMock) as transport:
            with self.assertRaises(ValueError):
                await suivi.demander_stockage_imprimante(contexte, "supprimer", "usb", (), "Cube.gcode")
            transport.assert_not_awaited()

    async def test_suppression_exige_jeton_neuf_relecture_et_meme_session(self):
        suivi = Suivi(None)
        catalogue = suivi.catalogue_imprimante
        contexte = (object(), 0, object(), 7, catalogue)
        suivi.contexte_stockage_imprimante = lambda: contexte
        suivi.lancement_disponible = lambda: True
        entree = {"filename": "Cube.gcode", "is_dir": False, "size": 0}
        ref = catalogue.projeter("usb", (), [entree])[0]["reference"]
        session = "a" * 64
        journal = SimpleNamespace(noter=lambda _: None)
        suivi.relever_dossier_imprimante = AsyncMock(return_value=[entree])
        suivi.lire_machine_pour_prevol = AsyncMock(return_value=({}, {}))
        suivi.demander_stockage_imprimante = AsyncMock(return_value={"state": "success"})
        with patch("suivi_fichiers.verifier_machine_au_repos") as repos:
            plan = await suivi.preparer_suppression_imprimante(session, "usb", ref)
            self.assertEqual(plan["fichier"], "Cube.gcode")
            self.assertEqual(await suivi.supprimer_fichier_imprimante("b" * 64, plan["jeton"], journal), "rejetee")
            self.assertEqual(await suivi.supprimer_fichier_imprimante(session, "f" * 32, journal), "rejetee")
            suivi.demander_stockage_imprimante.assert_not_awaited()
            plan = await suivi.preparer_suppression_imprimante(session, "usb", ref)
            suivi.relever_dossier_imprimante.return_value = [{**entree, "size": 42}]
            self.assertEqual(await suivi.supprimer_fichier_imprimante(session, plan["jeton"], journal), "rejetee")
            suivi.demander_stockage_imprimante.assert_not_awaited()
            suivi.relever_dossier_imprimante.return_value = [entree]
            plan = await suivi.preparer_suppression_imprimante(session, "usb", ref)
            self.assertEqual(await suivi.supprimer_fichier_imprimante(session, plan["jeton"], journal), "acceptee")
            repos.assert_called_once()
            suivi.demander_stockage_imprimante.assert_awaited_once_with(contexte, "supprimer", "usb", (), "Cube.gcode")
            self.assertEqual(await suivi.supprimer_fichier_imprimante(session, plan["jeton"], journal), "rejetee")
