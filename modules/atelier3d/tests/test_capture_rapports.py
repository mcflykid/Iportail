import json
import unittest

from capture_rapports import (CaptureRapports, DUREE_CAPTURE_S, DUREE_EXPORT_S, MAX_CHAMPS, cle_sure, etiquette,
                              forme_champs)

# Valeur fictive qui ne doit jamais apparaître dans une capture.
SECRET = "valeur-secrete-fictive"


class Horloge:
    def __init__(self):
        self.maintenant = 100.0

    def __call__(self):
        return self.maintenant


class Forme(unittest.TestCase):
    def test_noms_et_types_sans_aucune_valeur(self):
        rapport = {"type": "tempature", "state": "done", "msgid": 1234567, "data": {
            "nozzle_temp": 211.5, "note": SECRET, "actif": True, "vide": None,
            "slots": [{"index": 0, "type": SECRET}, {"index": 1}], "12345678": "x", "ABCDEF123456": "y"}}
        forme = forme_champs(rapport)
        texte = json.dumps(forme, ensure_ascii=False)
        self.assertNotIn(SECRET, texte)
        self.assertNotIn("211", texte)
        self.assertNotIn("1234567", texte)
        self.assertEqual(forme["champs"]["data.nozzle_temp"], {"type": "décimal"})
        self.assertEqual(forme["champs"]["data.slots"], {"type": "liste", "longueur": 2})
        self.assertEqual(forme["champs"]["data.slots[].index"], {"type": "entier"})
        self.assertEqual(forme["cles_masquees"], 2)

    def test_cle_qui_ressemble_a_un_identifiant_ou_une_etiquette_douteuse_ecartee(self):
        for cle in ("12345678", "SN0123456789AB", "a.b", "é", "", 7, None, "a" * 41):
            self.assertFalse(cle_sure(cle), cle)
        self.assertTrue(cle_sure("fan_speed_pct"))
        self.assertEqual(etiquette("printing"), "printing")
        for valeur in ("SN0123456789AB", "deux mots", 3, None, "x" * 33):
            self.assertIsNone(etiquette(valeur))

    def test_taille_profondeur_et_listes_bornees(self):
        large = forme_champs({f"champ{i}x": i for i in range(MAX_CHAMPS + 20)})
        self.assertEqual(len(large["champs"]), MAX_CHAMPS)
        self.assertTrue(large["tronque"])
        profond = courant = {}
        for _ in range(20):
            courant["a"] = {}
            courant = courant["a"]
        self.assertTrue(forme_champs(profond)["tronque"])
        liste = forme_champs({"l": list(range(50))})
        self.assertEqual(liste["champs"]["l"]["longueur"], 50)
        self.assertTrue(liste["tronque"])
        self.assertEqual(forme_champs("texte")["champs"], {})


class Capture(unittest.TestCase):
    def setUp(self):
        self.horloge = Horloge()
        self.capture = CaptureRapports(self.horloge)

    def test_inactive_tant_qu_elle_n_est_pas_demandee(self):
        self.capture.enregistrer(12, "mqtt", "fan", {"type": "fan"})
        self.assertIsNone(self.capture.exporter(12))

    def test_une_seule_imprimante_fenetre_bornee_et_export_limite_dans_le_temps(self):
        self.capture.demarrer(12)
        self.capture.enregistrer(99, "mqtt", "fan", {"type": "fan"})
        self.capture.enregistrer(None, "mqtt", "fan", {"type": "fan"})
        self.capture.enregistrer(12, "inconnue", "fan", {"type": "fan"})
        self.assertEqual(self.capture.exporter(12)["recus"], {"mqtt": 0, "cloud": 0})
        self.assertIsNone(self.capture.exporter(99))
        self.horloge.maintenant += DUREE_CAPTURE_S - 1
        self.capture.enregistrer(12, "mqtt", "fan", {"type": "fan"})
        self.horloge.maintenant += 2
        self.capture.enregistrer(12, "mqtt", "fan", {"type": "fan"})
        export = self.capture.exporter(12)
        self.assertEqual(export["recus"]["mqtt"], 1)
        self.assertFalse(export["en_cours"])
        self.horloge.maintenant += DUREE_EXPORT_S
        self.assertIsNone(self.capture.exporter(12))

    def test_repetitions_regroupees_et_forme_nouvelle_ajoutee(self):
        self.capture.demarrer(12)
        for temperature in (20, 21, 22):
            self.capture.enregistrer(12, "mqtt", "tempature", {"type": "tempature", "data": {"nozzle": temperature}})
        self.capture.enregistrer(12, "mqtt", "tempature", {"type": "tempature", "data": {"nozzle": 20, "bed": 1}})
        lignes = self.capture.exporter(12)["echantillons"]["mqtt"]
        self.assertEqual([ligne["repetitions"] for ligne in lignes], [3, 1])
        self.assertEqual(lignes[0]["etiquettes"], {"type": "tempature"})
        self.assertNotIn("21", json.dumps(lignes))

    def test_nouvelle_capture_efface_la_precedente_et_les_echantillons_sont_bornes(self):
        self.capture.demarrer(12)
        for i in range(120):
            self.capture.enregistrer(12, "mqtt", f"nature{i}", {f"champ{i}x": 1})
        self.assertEqual(len(self.capture.exporter(12)["echantillons"]["mqtt"]), 80)
        self.assertEqual(self.capture.exporter(12)["recus"]["mqtt"], 120)
        self.capture.demarrer(13)
        self.assertIsNone(self.capture.exporter(12))
        self.assertEqual(self.capture.exporter(13)["echantillons"]["mqtt"], [])

    def test_etiquettes_de_protocole_douteuses_ecartees(self):
        self.capture.demarrer(12)
        self.capture.enregistrer(12, "cloud", "printer_info", {"type": SECRET + " libre", "action": "get", "state": 5})
        ligne = self.capture.exporter(12)["echantillons"]["cloud"][0]
        self.assertEqual(ligne["etiquettes"], {"action": "get"})
        self.assertNotIn(SECRET, json.dumps(ligne))
