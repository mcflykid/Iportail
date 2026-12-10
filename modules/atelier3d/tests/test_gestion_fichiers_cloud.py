import unittest
from types import SimpleNamespace
from unittest.mock import AsyncMock, Mock, patch

from anycubic.http_transport import AnycubicRateLimited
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
        operation = self.gestion.confirmer(SESSION, self.compte, plan["jeton"])
        self.assertEqual(operation.cibles[0].corps, {"id": 13, "name": "Nouveau"})
        self.assertTrue(await operation.verifier(self.lire))
        with self.assertRaises(ValueError):
            self.gestion.confirmer(SESSION, self.compte, plan["jeton"])

    async def test_suppression_exige_le_meme_compte_et_un_jeton_neuf(self):
        choix = {"action": "supprimer", "reference": self.ref}
        plan = self.gestion.preparer(SESSION, self.compte, choix)
        with self.assertRaises(ValueError):
            self.gestion.confirmer("b" * 64, self.compte, plan["jeton"])
        self.assertEqual(self.gestion.confirmer(SESSION, self.compte, plan["jeton"]).action, "supprimer")
        with self.assertRaises(ValueError, msg="jeton rejoué"):
            self.gestion.confirmer(SESSION, self.compte, plan["jeton"])
        plan = self.gestion.preparer(SESSION, self.compte, choix)
        with self.assertRaises(ValueError):
            self.gestion.confirmer(SESSION, (object(), self.bibliotheque), plan["jeton"])

    async def test_deplacement_relit_un_dossier_et_un_fichier_exact(self):
        plan = self.gestion.preparer(SESSION, self.compte, {
            "action": "deplacer", "reference": self.ref, "destination": self.destination,
        })
        operation = self.gestion.confirmer(SESSION, self.compte, plan["jeton"])
        self.assertEqual(operation.cibles[0].corps, {"target_folder_id": 8, "file_ids": [13], "folder_ids": []})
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
        with patch("suivi_fichiers.modifier_stockage", new_callable=AsyncMock,
                   return_value={"code": 1, "data": {"failed": [13]}}) as envoyer:
            autre_session = await suivi.confirmer_modification_cloud("b" * 64, plan["jeton"], journal)
            self.assertEqual(autre_session, "rejetee")
            envoyer.assert_not_awaited()
            journal.noter.assert_not_called()
            plan = await suivi.preparer_modification_cloud(SESSION, choix)
            resultat = await suivi.confirmer_modification_cloud(SESSION, plan["jeton"], journal)
            self.assertEqual(resultat, "incertaine")
            reponse = await suivi.confirmer_modification_cloud(SESSION, plan["jeton"], journal)
            self.assertEqual(reponse, "rejetee")
            envoyer.assert_awaited_once()
            self.assertIsNone(self.bibliotheque.derniere_page)
            self.assertEqual([x.args[0]["resultat"] for x in journal.noter.call_args_list], ["en_cours", "incertaine"])
            self.assertTrue(all(x.args[0]["action"] == "supprimer-fichier" for x in journal.noter.call_args_list))

    async def test_lot_refuse_les_doublons_et_recontrole_toutes_les_cibles(self):
        second = {**FICHIER, "id": 14, "old_filename": "Autre.gcode.3mf"}
        self.donnees[FICHIERS_DOSSIER_CLOUD].append(second)
        vue = await self.bibliotheque.lire("racine", 1, self.lire)
        refs = [f["reference"] for f in vue["fichiers"]]
        for choix in [
            {"action": "supprimer", "references": [refs[0], refs[0]]},
            {"action": "supprimer", "references": [refs[0], "0" * 32]},
            {"action": "supprimer", "references": refs, "reference": refs[0]},
            {"action": "renommer", "references": refs, "nom": "Fictif"},
        ]:
            with self.assertRaises(ValueError):
                self.gestion.preparer(SESSION, self.compte, choix)
        plan = self.gestion.preparer(SESSION, self.compte, {"action": "supprimer", "references": refs})
        self.assertEqual(plan["fichiers"], [FICHIER["old_filename"], second["old_filename"]])
        operation = self.gestion.confirmer(SESSION, self.compte, plan["jeton"])
        self.assertTrue(await operation.verifier(self.lire))
        self.donnees[FICHIERS_DOSSIER_CLOUD][1] = {**second, "old_filename": "Nom modifié.gcode.3mf"}
        self.assertFalse(await operation.verifier(self.lire))

    async def test_lot_rapporte_les_resultats_partiels_et_arrete_sur_un_accuse_ambigu(self):
        self.donnees[FICHIERS_DOSSIER_CLOUD].extend([
            {**FICHIER, "id": 14, "old_filename": "Autre.gcode.3mf"},
            {**FICHIER, "id": 15, "old_filename": "Encore.gcode.3mf"},
        ])
        vue = await self.bibliotheque.lire("racine", 1, self.lire)
        refs = [f["reference"] for f in vue["fichiers"]]
        suivi = Suivi(None)
        suivi.client = SimpleNamespace(revision=0, _cloud_request_budget=SimpleNamespace(acquire=AsyncMock()))
        suivi.bibliotheque_cloud = ((suivi.client, 0), self.bibliotheque)
        suivi.entetes_pilotage = lambda: {}
        suivi.lire_cloud_bornee = lambda _requete, endpoint, **kwargs: self.lire(endpoint, **kwargs)
        journal = Mock()
        choix = {"action": "supprimer", "references": refs}
        plan = await suivi.preparer_modification_cloud(SESSION, choix)
        with patch("suivi_fichiers.modifier_stockage", new_callable=AsyncMock, side_effect=[
            {"code": 1, "data": ""}, TimeoutError(),
        ]) as envoyer:
            self.assertEqual(await suivi.confirmer_modification_cloud("b" * 64, plan["jeton"], journal), "rejetee")
            envoyer.assert_not_awaited()
            plan = await suivi.preparer_modification_cloud(SESSION, choix)
            resultat = await suivi.confirmer_modification_cloud(SESSION, plan["jeton"], journal)
            self.assertEqual(resultat, ["acceptee", "incertaine", "non_envoyee"])
            self.assertEqual([appel.args[2] for appel in envoyer.await_args_list], [{"idArr": [13]}, {"idArr": [14]}])
            self.assertEqual(suivi.client._cloud_request_budget.acquire.await_count, 2)
            self.assertIsNone(self.bibliotheque.derniere_page)
            self.assertEqual([x.args[0]["resultat"] for x in journal.noter.call_args_list],
                             ["en_cours", "acceptee", "en_cours", "incertaine"])
            self.assertEqual(await suivi.confirmer_modification_cloud(SESSION, plan["jeton"], journal), "rejetee")
            self.assertEqual(envoyer.await_count, 2)

    async def test_budget_bloque_apres_un_deplacement_sans_envoyer_la_suite(self):
        self.donnees[FICHIERS_DOSSIER_CLOUD].append({**FICHIER, "id": 14, "old_filename": "Autre.gcode.3mf"})
        vue = await self.bibliotheque.lire("racine", 1, self.lire)
        suivi = Suivi(None)
        budget = SimpleNamespace(acquire=AsyncMock(side_effect=[None, AnycubicRateLimited(30)]))
        suivi.client = SimpleNamespace(revision=0, _cloud_request_budget=budget)
        suivi.bibliotheque_cloud = ((suivi.client, 0), self.bibliotheque)
        suivi.entetes_pilotage = lambda: {}
        suivi.lire_cloud_bornee = lambda _requete, endpoint, **kwargs: self.lire(endpoint, **kwargs)
        plan = await suivi.preparer_modification_cloud(SESSION, {
            "action": "deplacer", "references": [f["reference"] for f in vue["fichiers"]],
            "destination": self.destination,
        })
        journal = Mock()
        with patch("suivi_fichiers.modifier_stockage", new_callable=AsyncMock,
                   return_value={"code": 1, "data": ""}) as envoyer:
            resultat = await suivi.confirmer_modification_cloud(SESSION, plan["jeton"], journal)
        self.assertEqual(resultat, ["acceptee", "occupee"])
        envoyer.assert_awaited_once()
        self.assertEqual(envoyer.await_args.args[2], {"target_folder_id": 8, "file_ids": [13], "folder_ids": []})
        self.assertEqual(journal.noter.call_count, 2)
