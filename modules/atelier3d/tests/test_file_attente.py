import os
import tempfile
import time
import unittest
from pathlib import Path
from types import SimpleNamespace
from unittest.mock import AsyncMock, patch

from file_attente import FileAttente
from fichiers_cloud import BibliothequeCloud
from lecteur import Suivi
from pilotage import FICHIERS_DOSSIER_CLOUD
from test_lancement_cloud import CIBLE, DETAIL, GCODE


class StockageFileAttente(unittest.TestCase):
    def test_file_bornee_isolee_et_persistante(self):
        cible = "a" * 64
        autre = "b" * 64
        cube = (40, 100, 0, "cube.gcode")
        boite = (41, 101, 2, "boite.gcode")
        with tempfile.TemporaryDirectory() as dossier:
            prive = Path(dossier)
            file = FileAttente(prive)
            premier = file.modifier(cible, "ajouter", fichier=cube, page=1)
            ref_cube = premier["entrees"][0]["reference"]
            ajoute = file.modifier(cible, "ajouter", fichier=boite, page=3)
            ref_boite = ajoute["entrees"][1]["reference"]
            self.assertEqual(file.modifier(cible, "ajouter", fichier=cube, page=1), ajoute)
            with self.assertRaises(ValueError):
                file.modifier(cible, "ajouter", fichier=(40, 102, 0, "cube.gcode"), page=1)
            deplace = file.modifier(cible, "monter", ref_boite)
            self.assertNotEqual(deplace["revision"], ajoute["revision"])
            self.assertEqual([e["reference"] for e in deplace["entrees"]], [ref_boite, ref_cube])
            self.assertEqual(FileAttente(prive).lire(cible), deplace)
            self.assertEqual(FileAttente(prive).lire(autre)["entrees"], [])
            with self.assertRaises(ValueError):
                file.modifier(autre, "retirer", ref_boite)
            restaure = file.modifier(cible, "descendre", ref_boite)
            self.assertNotEqual(restaure["revision"], ajoute["revision"])
            self.assertEqual([e["reference"] for e in restaure["entrees"]], [ref_cube, ref_boite])
            file.modifier(cible, "retirer", ref_cube)
            self.assertEqual(file.lire(cible)["entrees"], deplace["entrees"][:1])
            self.assertEqual(os.stat(prive / "file-attente.json").st_mode & 0o777, 0o600)
            for i in range(2, 31):
                file.modifier(cible, "ajouter", fichier=(100 + i, 200 + i, 0, f"piece-{i}.gcode"), page=1)
            with self.assertRaises(ValueError):
                file.modifier(cible, "ajouter", fichier=(500, 600, 0, "trop.gcode"), page=1)
            self.assertEqual(len(file.lire(cible)["entrees"]), 30)

    def test_refuse_les_fichiers_invalides_et_les_liens(self):
        cible = "a" * 64
        with tempfile.TemporaryDirectory() as dossier:
            prive = Path(dossier) / "prive"
            prive.mkdir(mode=0o700)
            file = FileAttente(prive)
            for fichier in [(40, None, 0, "cube.gcode"), (40, 100, 0, "../cube.gcode"), (40, 100, 0, "cube.3mf")]:
                with self.assertRaises(ValueError):
                    file.modifier(cible, "ajouter", fichier=fichier, page=1)
            ailleurs = Path(dossier) / "ailleurs"
            ailleurs.write_text("{}")
            (prive / "file-attente.json").symlink_to(ailleurs)
            with self.assertRaises(OSError):
                file.lire(cible)
            self.assertEqual(ailleurs.read_text(), "{}")


class LancementFileAttente(unittest.IsolatedAsyncioTestCase):
    async def test_un_envoi_exige_un_marqueur_durable_et_un_retrait_incomplet_bloque_la_reprise(self):
        cible = "a" * 32
        fichiers = [{"id": 41, "gcode_id": 17, "is_folder": 0, "folder_id": 0, "old_filename": "cube.gcode"}]
        for action_en_echec in ("reserver", "retirer"):
            with self.subTest(action=action_en_echec), tempfile.TemporaryDirectory() as dossier:
                stockage = FileAttente(Path(dossier))
                suivi = Suivi(None, file_attente=stockage)
                suivi.client = SimpleNamespace(anycubic_auth=SimpleNamespace(api_user_id=31), revision=0,
                                               _cloud_request_budget=SimpleNamespace(acquire=AsyncMock()))
                suivi.etat, suivi.selection, suivi.cible = "disponible", cible, (12, None)
                suivi.releves.machine["statut"] = {"valeur": "au_repos"}
                suivi.entetes_pilotage = lambda: {}
                suivi.lire_machine_pour_prevol = AsyncMock(return_value=(CIBLE, DETAIL))
                cle = suivi.cle_thermique()
                entree = stockage.modifier(cle, "ajouter", fichier=(41, 17, 0, "cube.gcode"), page=1)["entrees"][0]
                reference = entree["reference"]

                async def lire(_fonction, endpoint, **_donnees):
                    return fichiers if endpoint == FICHIERS_DOSSIER_CLOUD else GCODE

                suivi.lire_cloud_bornee = lire
                action = "lancer-file-attente"
                plan = await suivi.preparer_lancement_source(action, reference)
                ordre = {"action": action, "imprimante": cible, "reference": reference,
                         "preuve": plan["preuve"], "expireA": round(time.time() * 1000) + 59_000}
                modifier = stockage.modifier

                def ecriture(cle, action, *args, **kwargs):
                    if action == action_en_echec:
                        raise OSError("Disque fictif indisponible")
                    return modifier(cle, action, *args, **kwargs)

                with patch.object(stockage, "modifier", side_effect=ecriture), patch(
                    "suivi_lancements.transmettre_lancement", new_callable=AsyncMock, return_value="acceptee"
                ) as envoyer:
                    resultat = await suivi.lancer_cloud(ordre)
                    if action_en_echec == "reserver":
                        self.assertEqual(resultat, "rejetee")
                        envoyer.assert_not_awaited()
                    else:
                        self.assertEqual(resultat, "acceptee_retrait_incomplet")
                        envoyer.assert_awaited_once()
                        suivi.file_attente = FileAttente(Path(dossier))
                        vue = await suivi.gerer_file_attente(cible)
                        self.assertEqual(vue["entrees"][0]["a_verifier"], True)
                        self.assertEqual(await suivi.preparer_lancement_source(action, reference), {})

    async def test_prevol_frais_revocable_et_retrait_apres_acceptation(self):
        with tempfile.TemporaryDirectory() as dossier:
            suivi = Suivi(None, file_attente=FileAttente(Path(dossier)))
            cible = "a" * 32
            suivi.client = SimpleNamespace(anycubic_auth=SimpleNamespace(api_user_id=31), revision=0,
                                           _cloud_request_budget=SimpleNamespace(acquire=AsyncMock()))
            suivi.etat, suivi.selection, suivi.cible = "disponible", cible, (12, None)
            suivi.releves.machine["statut"] = {"valeur": "au_repos"}
            suivi.entetes_pilotage = lambda: {}
            suivi.lire_machine_pour_prevol = AsyncMock(return_value=(CIBLE, DETAIL))
            bibliotheque = BibliothequeCloud(b"f" * 32)
            fichiers = [{"id": 41, "gcode_id": 17, "is_folder": 0, "folder_id": 0, "old_filename": "cube.gcode"},
                        {"id": 42, "gcode_id": 18, "is_folder": 0, "folder_id": 0, "old_filename": "boite.gcode"}]
            vue = bibliotheque.catalogue.fichiers(fichiers, 0)
            bibliotheque.derniere_page = (0, 1, time.monotonic())
            suivi.bibliotheque_cloud = ((suivi.client, 0), bibliotheque)
            for fichier in vue["fichiers"]:
                file = await suivi.gerer_file_attente(cible, "ajouter", fichier["reference"])
            ref_cube, ref_boite = [e["reference"] for e in file["entrees"]]
            self.assertEqual(set(file["entrees"][0]), {"reference", "nom"})
            with self.assertRaises(ValueError):
                await suivi.gerer_file_attente("b" * 32, "retirer", ref_cube)
            suivi.client.anycubic_auth.api_user_id = 32
            self.assertEqual((await suivi.gerer_file_attente(cible))["entrees"], [])
            suivi.client.anycubic_auth.api_user_id = 31
            suivi.bibliotheque_cloud = None

            async def lire(_fonction, endpoint, **donnees):
                if endpoint == FICHIERS_DOSSIER_CLOUD:
                    self.assertEqual(donnees["corps"]["folder_id"], 0)
                    return fichiers
                self.assertEqual(donnees["query"], {"id": "17"})
                return GCODE

            suivi.lire_cloud_bornee = lire
            action = "lancer-file-attente"
            self.assertEqual(await suivi.preparer_lancement_source(action, ref_boite), {})
            plan = await suivi.preparer_lancement_source(action, ref_cube)
            self.assertEqual(plan["fichier"], "cube.gcode")
            ordre = {"action": action, "imprimante": cible, "reference": ref_cube,
                     "preuve": plan["preuve"], "expireA": round(time.time() * 1000) + 59_000}
            with patch("suivi_lancements.transmettre_lancement", new_callable=AsyncMock, return_value="acceptee") as envoyer:
                await suivi.gerer_file_attente(cible, "monter", ref_boite)
                await suivi.gerer_file_attente(cible, "descendre", ref_boite)
                self.assertEqual(await suivi.lancer_cloud(ordre), "rejetee")
                envoyer.assert_not_awaited()
                ordre["preuve"] = (await suivi.preparer_lancement_source(action, ref_cube))["preuve"]
                ancien = fichiers.pop(0)
                self.assertEqual(await suivi.lancer_cloud(ordre), "rejetee")
                envoyer.assert_not_awaited()
                fichiers.insert(0, ancien)
                self.assertEqual(await suivi.lancer_cloud(ordre), "acceptee")
                self.assertEqual(await suivi.lancer_cloud(ordre), "rejetee")
                envoyer.assert_awaited_once()
                self.assertEqual(envoyer.await_args.args[1:3], (12, 41))
            self.assertEqual((await suivi.gerer_file_attente(cible))["entrees"],
                             [{"reference": ref_boite, "nom": "boite.gcode"}])
