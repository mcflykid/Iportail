import unittest
from unittest.mock import AsyncMock, call

from anycubic_cloud_api.const.api_endpoints import API_ENDPOINT
from fichiers_cloud import BibliothequeCloud, CatalogueCloud, quota
from pilotage import DOSSIERS_CLOUD, FICHIERS_DOSSIER_CLOUD


class CatalogueTest(unittest.TestCase):
    def setUp(self):
        self.catalogue = CatalogueCloud(b"x" * 32)

    def test_arborescence_bornee_et_references_opaques(self):
        public = self.catalogue.dossiers([
            {"id": 13, "parent_folder_id": 8, "name": "Détails"},
            {"id": 8, "parent_folder_id": 0, "name": "Projets"},
            {"id": 14, "parent_folder_id": 14, "name": "Cycle"},
            {"id": 15, "parent_folder_id": 8, "name": "../fictif"},
        ])
        self.assertEqual([ligne["nom"] for ligne in public], ["Projets", "Détails"])
        reference = public[0]["reference"]
        self.assertRegex(reference, r"^[0-9a-f]{32}$")
        self.assertEqual(self.catalogue.dossier_interne(reference), 8)
        self.assertEqual(public[1]["parent"], reference)
        self.assertIsNone(self.catalogue.dossier_interne("8"))
        self.assertIsNone(CatalogueCloud(b"y" * 32).dossier_interne(reference))

    def test_fichiers_ne_laissent_sortir_ni_identifiants_ni_adresses(self):
        fichier = {"id": 87, "gcode_id": 9, "old_filename": "<Étiquette>.gcode", "size": 0,
                   "folder_id": 0, "is_folder": 0, "url": "https://exemple.invalid/fichier"}
        page = self.catalogue.fichiers([fichier, {**fichier, "id": 88, "folder_id": 5}], 0)
        self.assertEqual(len(page["fichiers"]), 1)
        self.assertFalse(page["suite"])
        vue = page["fichiers"][0]
        self.assertEqual(set(vue), {"reference", "nom", "octets", "ajoute_le", "gcode_associe", "apercu", "telechargeable"})
        self.assertEqual(vue["nom"], "<Étiquette>.gcode")
        self.assertEqual(vue["octets"], 0)
        self.assertTrue(vue["gcode_associe"])
        self.assertEqual(self.catalogue.fichier_interne(vue["reference"]), (87, 9, 0, "<Étiquette>.gcode"))

    def test_page_suivante_distingue_lignes_recues_et_lignes_affichables(self):
        lignes = [{"id": i, "old_filename": "A.gcode", "is_folder": 0, "folder_id": 0} for i in range(1, 21)]
        lignes[0]["old_filename"] = "../sortie.gcode"
        page = self.catalogue.fichiers(lignes, 0)
        self.assertEqual(len(page["fichiers"]), 19)
        self.assertTrue(page["suite"])
        premiere = page["fichiers"][0]["reference"]
        self.catalogue.fichiers([], 0)
        self.assertIsNone(self.catalogue.fichier_interne(premiere))
        with self.assertRaises(ValueError):
            self.catalogue.fichiers([*lignes, lignes[0]], 0)

    def test_quotas_en_octets_preservent_zero(self):
        self.assertEqual(quota({"total_bytes": 100, "used_bytes": "0"}), {"total": 100, "utilise": 0})
        self.assertIsNone(quota({"total_bytes": 5, "used_bytes": 10}))


class LectureBibliotheque(unittest.IsolatedAsyncioTestCase):
    async def test_budget_de_lecture_avec_contrat_ferme_et_pages(self):
        compte = BibliothequeCloud(b"x" * 32)
        racine = [{"id": 8, "parent_folder_id": 0, "name": "Projets"}]
        simulateur = AsyncMock(side_effect=[racine, [], {"used_bytes": 0, "total_bytes": 10}, []])
        initial = await compte.lire("racine", 1, simulateur)
        self.assertEqual(initial["quota"], {"utilise": 0, "total": 10})
        reference = initial["dossiers"][0]["reference"]
        second = await compte.lire(reference, 2, simulateur)
        self.assertEqual(second["fichiers"], [])
        self.assertEqual(simulateur.await_args_list, [
            call(DOSSIERS_CLOUD, query={"parent_folder_id": "0", "all": "true"}),
            call(FICHIERS_DOSSIER_CLOUD, corps={"page": 1, "limit": 20, "file_type": 0, "orderby": 1,
                 "machine_type": 0, "folder_id": 0, "filename": "", "file_extension_type": 0}),
            call(API_ENDPOINT.user_store, corps={}),
            call(FICHIERS_DOSSIER_CLOUD, corps={"page": 2, "limit": 20, "file_type": 0, "orderby": 1,
                 "machine_type": 0, "folder_id": 8, "filename": "", "file_extension_type": 0}),
        ])
        autre = BibliothequeCloud(b"y" * 32)
        lire_autre = AsyncMock(return_value=racine)
        self.assertEqual((await autre.lire(reference, 1, lire_autre))["etat"], "dossier_indisponible")
        lire_autre.assert_awaited_once()

    async def test_quota_en_panne_laisse_la_liste_accessible(self):
        compte = BibliothequeCloud(b"x" * 32)
        resultat = await compte.lire("racine", 1, AsyncMock(side_effect=[[], [], TimeoutError()]))
        self.assertEqual(resultat, {"etat": "disponible", "dossiers": [], "quota": None, "fichiers": [], "suite": False})
