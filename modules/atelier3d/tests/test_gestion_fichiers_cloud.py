import unittest
from types import SimpleNamespace
from unittest.mock import AsyncMock, Mock, patch

from fichiers_cloud import BibliothequeCloud
from gestion_fichiers_cloud import GestionFichiers
from lecteur import Suivi
from pilotage import DOSSIERS_CLOUD, FICHIERS_DOSSIER_CLOUD


SESSION = "a" * 64
FICHIER = {"id": 13, "folder_id": 0, "is_folder": 0, "old_filename": "Pièce.gcode.3mf", "file_extension": "gcode.3mf"}
DOSSIERS = [{"id": 8, "parent_folder_id": 0, "name": "Projets"}]


class GestionCloud(unittest.IsolatedAsyncioTestCase):
    async def asyncSetUp(self):
        self.bibliotheque = BibliothequeCloud(b"catalogue-fictif")
        self.compte = (object(), self.bibliotheque)
        self.gestion = GestionFichiers()
        self.donnees = {DOSSIERS_CLOUD: DOSSIERS, FICHIERS_DOSSIER_CLOUD: [FICHIER]}
        vue = await self.bibliotheque.lire("racine", 1, self.lire)
        self.ref = vue["fichiers"][0]["reference"]
        self.destination = vue["dossiers"][0]["reference"]

    async def lire(self, endpoint, **_):
        return self.donnees.get(endpoint, {})

    async def test_renommage_preserve_extension_et_identite(self):
        for nom in ("../Cube", "", "Nouveau.gcode.3mf.gcode.3mf"):
            choix = {"action": "renommer", "reference": self.ref, "nom": nom}
            if nom != "Nouveau.gcode.3mf.gcode.3mf":
                with self.assertRaises(ValueError):
                    self.gestion.preparer(SESSION, self.compte, choix)
            else:
                plan = self.gestion.preparer(SESSION, self.compte, choix)
        self.assertEqual(plan["nouveau_nom"], "Nouveau.gcode.3mf")
        operation = self.gestion.confirmer(SESSION, self.compte, plan["jeton"], None)
        self.assertEqual(operation.corps, {"id": 13, "name": "Nouveau"})
        self.assertTrue(await operation.verifier(self.lire))
        with self.assertRaises(ValueError):
            self.gestion.confirmer(SESSION, self.compte, plan["jeton"], None)

    async def test_suppression_exige_la_saisie_et_le_meme_compte(self):
        choix = {"action": "supprimer", "reference": self.ref}
        plan = self.gestion.preparer(SESSION, self.compte, choix)
        with self.assertRaises(ValueError):
            self.gestion.confirmer("b" * 64, self.compte, plan["jeton"], "SUPPRIMER")
        with self.assertRaises(ValueError):
            self.gestion.confirmer(SESSION, self.compte, plan["jeton"], "supprimer")
        plan = self.gestion.preparer(SESSION, self.compte, choix)
        with self.assertRaises(ValueError):
            self.gestion.confirmer(SESSION, (object(), self.bibliotheque), plan["jeton"], "SUPPRIMER")

    async def test_deplacement_relit_un_dossier_et_un_fichier_exact(self):
        plan = self.gestion.preparer(SESSION, self.compte, {
            "action": "deplacer", "reference": self.ref, "destination": self.destination,
        })
        operation = self.gestion.confirmer(SESSION, self.compte, plan["jeton"], None)
        self.assertEqual(operation.corps, {"target_folder_id": 8, "file_ids": [13], "folder_ids": []})
        self.assertTrue(await operation.verifier(self.lire))
        self.donnees[DOSSIERS_CLOUD] = [{**DOSSIERS[0], "name": "Autre"}]
        self.assertFalse(await operation.verifier(self.lire))
        self.donnees[DOSSIERS_CLOUD] = DOSSIERS
        self.donnees[FICHIERS_DOSSIER_CLOUD] = [{**FICHIER, "old_filename": "Autre.3mf"}]
        self.assertFalse(await operation.verifier(self.lire))

    async def test_un_accuse_ambigu_est_journalise_sans_reenvoi(self):
        suivi = Suivi(None)
        suivi.client = SimpleNamespace(revision=0, _cloud_request_budget=SimpleNamespace(acquire=AsyncMock()))
        suivi.bibliotheque_cloud = ((suivi.client, 0), self.bibliotheque)
        suivi.entetes_pilotage = lambda: {}
        suivi.lire_cloud_bornee = lambda _requete, endpoint, **kwargs: self.lire(endpoint, **kwargs)
        choix = {"action": "supprimer", "reference": self.ref}
        journal = Mock()
        plan = await suivi.preparer_modification_cloud(SESSION, choix)
        with patch("lecteur.modifier_stockage", new_callable=AsyncMock,
                   return_value={"code": 1, "data": {"failed": [13]}}) as envoyer:
            incorrect = await suivi.confirmer_modification_cloud(SESSION, plan["jeton"], None, journal)
            self.assertEqual(incorrect, "rejetee")
            envoyer.assert_not_awaited()
            journal.noter.assert_not_called()
            plan = await suivi.preparer_modification_cloud(SESSION, choix)
            resultat = await suivi.confirmer_modification_cloud(SESSION, plan["jeton"], "SUPPRIMER", journal)
            self.assertEqual(resultat, "incertaine")
            reponse = await suivi.confirmer_modification_cloud(SESSION, plan["jeton"], "SUPPRIMER", journal)
            self.assertEqual(reponse, "rejetee")
            envoyer.assert_awaited_once()
            self.assertIsNone(self.bibliotheque.derniere_page)
            self.assertEqual([x.args[0]["resultat"] for x in journal.noter.call_args_list], ["en_cours", "incertaine"])
            self.assertTrue(all(x.args[0]["action"] == "supprimer-fichier" for x in journal.noter.call_args_list))
