import tempfile
import unittest
from datetime import datetime

from fiches_filament import FichesFilament
from releves import Releves
from routes_lecteur import lire_bobines_cible, lire_reglages_cible, modifier_bobine_cible, modifier_reglages_cible
from sechage_ace import prevol_sechage
from unittest.mock import Mock


CIBLE = {"id": 12, "model": "Anycubic Kobra S1", "device_status": 1, "is_printing": 1}
ACE = {"id": 0, "model_id": 40002, "drying_status": {"status": 0}}
DETAIL = {"id": 12, "multi_color_box": [ACE], "project": {"id": 96, "print_status": 2}}


class AceBobines(unittest.TestCase):
    COMPTE_A, COMPTE_B = 101, 202
    MACHINE_A, MACHINE_B, REF_A, REF_B = 7, 9, "a" * 32, "b" * 32

    def test_inventaire_stable_stock_declare_et_deplacement_atomique_horodate(self):
        with tempfile.TemporaryDirectory() as dossier:
            stockage = FichesFilament(dossier)
            identifiant = stockage.creer_bobine(self.COMPTE_A, self.MACHINE_A,
                                                {"nom": "PLA fictif", "matiere": "PLA", "stock_g": 750})
            premiere = stockage.lire_bobines(self.COMPTE_A, self.MACHINE_A)
            self.assertEqual(premiere[0]["id"], identifiant)
            self.assertEqual(premiere[0]["stock_g"], 750)
            stockage.deplacer_bobine(self.COMPTE_A, self.MACHINE_A, identifiant, 0, 3)
            bobine, = stockage.lire_bobines(self.COMPTE_A, self.MACHINE_A)
            self.assertEqual((bobine["boitier"], bobine["case"]), (0, 3))
            self.assertIsNotNone(datetime.fromisoformat(bobine["affectee_le"].replace("Z", "+00:00")))
            stockage.deplacer_bobine(self.COMPTE_A, self.MACHINE_A, identifiant, 0, 4)
            self.assertEqual(len(stockage.lire_bobines(self.COMPTE_A, self.MACHINE_A)), 1)

    def test_deplacement_refuse_case_occupee_et_valeurs_hors_bornes(self):
        with tempfile.TemporaryDirectory() as dossier:
            stockage = FichesFilament(dossier)
            a = stockage.creer_bobine(self.COMPTE_A, self.MACHINE_A,
                                      {"nom": "PLA fictif A", "matiere": "PLA", "stock_g": 500})
            b = stockage.creer_bobine(self.COMPTE_A, self.MACHINE_A,
                                      {"nom": "PLA fictif B", "matiere": "PLA", "stock_g": 250})
            stockage.deplacer_bobine(self.COMPTE_A, self.MACHINE_A, a, 0, 1)
            with self.assertRaises(ValueError):
                stockage.deplacer_bobine(self.COMPTE_A, self.MACHINE_A, b, 0, 1)
            for valeurs in ({"nom": "", "matiere": "PLA", "stock_g": 10},
                            {"nom": "PLA", "matiere": "PLA", "stock_g": -1},
                            {"nom": "PLA", "matiere": "PLA", "stock_g": 1.5}):
                with self.assertRaises(ValueError):
                    stockage.creer_bobine(self.COMPTE_A, self.MACHINE_A, valeurs)

    def test_reglages_ace_bornes_et_prevol_avec_confirmation_a_jour(self):
        with tempfile.TemporaryDirectory() as dossier:
            stockage = FichesFilament(dossier)
            reglages = {"sechage": {"temperature": 45, "duree": 120},
                        "seuils_humidite": {"attention": 35, "critique": 50}}
            stockage.modifier_reglages_ace(self.COMPTE_A, self.MACHINE_A, reglages)
            self.assertEqual(stockage.lire_reglages_ace(self.COMPTE_A, self.MACHINE_A), reglages)
            plan = prevol_sechage("secher", CIBLE, DETAIL, reglages["sechage"])
            self.assertEqual((plan["temperature"], plan["duree"]), (45, 120))
            for invalides in (
                {"sechage": {"temperature": 96, "duree": 60}, "seuils_humidite": {"attention": 35, "critique": 50}},
                {"sechage": {"temperature": 45, "duree": 120}, "seuils_humidite": {"attention": 50, "critique": 35}},
                {"sechage": {"temperature": 50, "duree": 120}, "seuils_humidite": {"attention": 35, "critique": 50}},
            ):
                with self.assertRaises(ValueError):
                    stockage.modifier_reglages_ace(self.COMPTE_A, self.MACHINE_A, invalides)
            with self.assertRaises(ValueError):
                prevol_sechage("secher", CIBLE, DETAIL, {"temperature": 100, "duree": 120})

    def test_configuration_et_inventaire_persistent_apres_reouverture(self):
        with tempfile.TemporaryDirectory() as dossier:
            stockage = FichesFilament(dossier)
            identifiant = stockage.creer_bobine(self.COMPTE_A, self.MACHINE_A,
                                                {"nom": "PETG fictif", "matiere": "PETG", "stock_g": 300})
            stockage.deplacer_bobine(self.COMPTE_A, self.MACHINE_A, identifiant, 0, 2)
            reouvert = FichesFilament(dossier)
            self.assertEqual(reouvert.lire_bobines(self.COMPTE_A, self.MACHINE_A)[0]["id"], identifiant)
            self.assertEqual((reouvert.lire_bobines(self.COMPTE_A, self.MACHINE_A)[0]["boitier"],
                              reouvert.lire_bobines(self.COMPTE_A, self.MACHINE_A)[0]["case"]), (0, 2))
            self.assertEqual(reouvert.lire_reglages_ace(self.COMPTE_A, self.MACHINE_A)["sechage"],
                             {"temperature": 45, "duree": 60})

    def test_isolation_compte_et_imprimante_apres_redemarrage(self):
        with tempfile.TemporaryDirectory() as dossier:
            stockage = FichesFilament(dossier)
            identifiant = stockage.creer_bobine(self.COMPTE_A, self.MACHINE_A,
                                                {"nom": "PLA fictif", "matiere": "PLA", "stock_g": 400})
            stockage.deplacer_bobine(self.COMPTE_A, self.MACHINE_A, identifiant, 0, 2)
            reglages = {"sechage": {"temperature": 45, "duree": 90},
                        "seuils_humidite": {"attention": 30, "critique": 45}}
            stockage.modifier_reglages_ace(self.COMPTE_A, self.MACHINE_A, reglages)
            reouvert = FichesFilament(dossier)
            self.assertEqual(reouvert.lire_bobines(self.COMPTE_A, self.MACHINE_A)[0]["id"], identifiant)
            self.assertEqual(reouvert.lire_reglages_ace(self.COMPTE_A, self.MACHINE_A), reglages)
            for compte, machine in ((self.COMPTE_B, self.MACHINE_A), (self.COMPTE_A, self.MACHINE_B),
                                    (self.COMPTE_B, self.MACHINE_B)):
                self.assertEqual(reouvert.lire_bobines(compte, machine), [])
                self.assertEqual(reouvert.lire_reglages_ace(compte, machine)["sechage"],
                                 {"temperature": 45, "duree": 60})

    def test_cible_post_obsolete_refusee_avant_acces_au_stockage(self):
        suivi = Mock()
        suivi.contexte_filaments.side_effect = ValueError("Cible obsolète")
        stockage = Mock()
        with self.assertRaises(ValueError):
            lire_bobines_cible(suivi, stockage, self.REF_A)
        with self.assertRaises(ValueError):
            modifier_bobine_cible(suivi, stockage, {"action": "creer-bobine", "imprimante": self.REF_A,
                                                   "nom": "PLA fictif", "matiere": "PLA", "stock_g": 200})
        with self.assertRaises(ValueError):
            lire_reglages_cible(suivi, stockage, self.REF_A)
        with self.assertRaises(ValueError):
            modifier_reglages_cible(suivi, stockage, {"imprimante": self.REF_A,
                "sechage": {"temperature": 45, "duree": 60},
                "seuils_humidite": {"attention": 35, "critique": 50}})
        stockage.lire_bobines.assert_not_called()
        stockage.creer_bobine.assert_not_called()
        stockage.lire_reglages_ace.assert_not_called()
        stockage.modifier_reglages_ace.assert_not_called()

    def test_donnees_ace_ne_rentrent_pas_dans_le_coffre_portable_des_profils(self):
        class Coffre:
            contenu = None

            def lire(self):
                return self.contenu, None

            def ecrire(self, contenu, _empreinte):
                self.contenu = contenu

        coffre = Coffre()
        with tempfile.TemporaryDirectory() as dossier:
            stockage = FichesFilament(dossier, coffre=coffre)
            stockage.creer_bobine(self.COMPTE_A, self.MACHINE_A,
                                  {"nom": "PETG fictif", "matiere": "PETG", "stock_g": 250})
            stockage.modifier_reglages_ace(self.COMPTE_A, self.MACHINE_A, {
                "sechage": {"temperature": 45, "duree": 60},
                "seuils_humidite": {"attention": 30, "critique": 50}})
            self.assertIsNone(coffre.contenu)
            stockage.modifier({"action": "enregistrer", "nom": "Profil fictif", "matiere": "PLA"})
            document = __import__("json").loads(coffre.contenu)
            self.assertEqual(set(document), {"v", "fiches"})

    def test_seuils_humidite_appliques_sans_transformer_une_mesure_absente_en_zero(self):
        releves = Releves()
        releves.ace[0] = {"numero": 1, "modele": "ACE 2 Pro", "emplacements": {},
                          "mesures": {"humidite_pct": {"valeur": 52, "source": "cloud_mqtt"}}}
        publie = releves.public(seuils_humidite={"attention": 35, "critique": 50})
        self.assertEqual(publie["ace"]["boitiers"][0]["mesures"]["humidite_etat"]["valeur"], "critique")
        releves.ace[0]["mesures"].pop("humidite_pct")
        publie = releves.public(seuils_humidite={"attention": 35, "critique": 50})
        self.assertNotIn("humidite_etat", publie["ace"]["boitiers"][0]["mesures"])
