import unittest

from messages_compte import (
    MAX_CLES, CollecteIds, TableCles, compteur, compteurs_historique, confirmee, corps_mutation, entree,
    ligne_slicer, non_lus_slicer, page, texte,
)

# Données fictives : aucun échange avec le Cloud Anycubic.
SLICER = {
    "code": 1,
    "pageData": {"total": 3},
    "data": [
        {"id": 901, "task_name": "cube.gcode", "printer_list": [{"printer_id": 12, "name": "Kobra du Cloud"}],
         "alarm_code": 200, "latest_time": 1767225600, "status": 0, "reason_desc": "Print complete"},
        {"id": 902, "task_name": "vase‮.gcode", "printer_list": [{"printer_id": 77, "name": "Autre\x00machine"}],
         "alarm_code": 10115, "created_time": 1767229200, "status": 1,
         "reason_desc": "The printer cannot parse the file."},
        {"id": 903, "task_name": "", "device_type": "Kobra S1", "alarm_code": "1201", "status": 0,
         "reason_desc": "Abnormal consumables, please reload consumables"},
    ],
}


class Normalisation(unittest.TestCase):
    def test_page_du_slicer_sans_identifiant_brut(self):
        cles = TableCles(b"s" * 32)
        resultat = page("slicer", SLICER, 1, cles, imprimantes={12: "Atelier fictif"}, non_lus=2)
        premiere, deuxieme, troisieme = resultat["notifications"]
        self.assertEqual(premiere["resultat"], "terminee")
        self.assertEqual(premiere["imprimante"], "Atelier fictif")
        self.assertEqual(premiere["date"], "2026-01-01T00:00:00+00:00")
        self.assertIs(premiere["lu"], False)
        self.assertEqual(premiere["raison"], "", "la description répète le résultat")
        self.assertIsNone(premiere["code_erreur"], "200 n’est pas une erreur")
        # Caractères de contrôle et de format retirés, nom de l’imprimante hors parc conservé.
        self.assertEqual(deuxieme["nom"], "vase .gcode")
        self.assertEqual(deuxieme["imprimante"], "Autre machine")
        self.assertEqual((deuxieme["code_erreur"], deuxieme["raison"]), (10115, ""))
        self.assertIs(deuxieme["lu"], True)
        self.assertEqual(troisieme["nom"], "Impression sans nom")
        self.assertEqual(troisieme["imprimante"], "Kobra S1")
        self.assertEqual(troisieme["raison"], "Problème de filament. Rechargez le filament.")
        self.assertEqual(troisieme["code_erreur"], 1201)
        self.assertEqual(resultat["non_lus"], 2)
        self.assertIs(resultat["suite"], False)
        texte_page = repr(resultat)
        for brut in ("901", "902", "903", "'12'", "77"):
            self.assertNotIn(brut, texte_page.replace("1767", ""))
        self.assertEqual(len({n["cle"] for n in resultat["notifications"]}), 3)

    def test_page_illisible_refusee(self):
        cles = TableCles()
        for reponse in ({"code": 0, "data": []}, {"code": 1, "data": {}}, {"code": 1, "data": [{"id": "x"}]},
                        {"code": 1, "data": [{"id": n} for n in range(1, 22)]}):
            with self.assertRaises(ValueError):
                page("slicer", reponse, 1, cles)

    def test_journal_historique(self):
        reponse = {"code": 1, "data": [
            {"id": 5, "title": "Print failed", "project_name": "pied.gcode", "printer_id": "12",
             "create_time": "1767225600", "read": 0, "reason": "Nozzle clogged", "reason_id": 3001},
            {"id": 6, "print_status": 3, "printer_name": "x" * 500, "read": True},
        ] + [{"id": n} for n in range(7, 25)]}
        resultat = page("historique", reponse, 1, TableCles(), {12: "Atelier fictif"}, non_lus=1, total=40)
        echec, arret = resultat["notifications"][:2]
        self.assertEqual((echec["resultat"], echec["raison"], echec["code_erreur"]), ("echec", "Nozzle clogged", 3001))
        self.assertEqual(echec["imprimante"], "Atelier fictif")
        self.assertEqual(arret["resultat"], "arretee")
        self.assertEqual(len(arret["imprimante"]), 100)
        self.assertIsNone(arret["lu"], "booléen refusé comme statut de lecture")
        self.assertIs(resultat["suite"], True)

    def test_titres_inconnus_et_valeurs_hostiles(self):
        self.assertEqual(entree({"title": "<img onerror=x>"})["resultat"], "info")
        self.assertIsNone(entree({"create_time": 9_999_999_999})["date"])
        self.assertIsNone(entree({"alarm_code": True})["code_erreur"])
        self.assertIsNone(ligne_slicer({"id": True}))
        self.assertEqual(texte("a​\tb\n\nc", 10), "a b c")
        self.assertIsNone(compteur("12345678901"))
        self.assertIsNone(compteur(-1))

    def test_compteurs(self):
        self.assertEqual(non_lus_slicer({"code": 1, "data": {"unread_total": 4}}), 4)
        self.assertIsNone(non_lus_slicer({"code": 0, "data": {"unread_total": 4}}))
        self.assertEqual(compteurs_historique({"code": 1, "data": [{"type": 2, "count": 9},
                                                                   {"type": 1, "count": "12", "newcount": 3}]}), (12, 3))
        self.assertEqual(compteurs_historique({"code": 1, "data": "?"}), (None, None))


class Cles(unittest.TestCase):
    def test_resolution_par_source_et_bornes(self):
        cles = TableCles(b"s" * 32)
        a, b = cles.cle("slicer", 1), cles.cle("slicer", 2)
        h = cles.cle("historique", 1)
        self.assertNotEqual(a, h, "les deux journaux ont des identifiants indépendants")
        self.assertEqual(cles.resoudre([a, b]), ("slicer", [1, 2]))
        self.assertIsNone(cles.resoudre([a, h]), "sélection mêlant deux journaux")
        self.assertIsNone(cles.resoudre([a, a]))
        self.assertIsNone(cles.resoudre([]))
        self.assertIsNone(cles.resoudre(["0" * 32]))
        self.assertIsNone(cles.resoudre([a.upper()]))
        cles.oublier("slicer", [1])
        self.assertIsNone(cles.resoudre([a]))
        self.assertEqual(cles.resoudre([b]), ("slicer", [2]))
        cles.vider()
        self.assertIsNone(cles.resoudre([b]))

    def test_secret_de_processus(self):
        self.assertNotEqual(TableCles().cle("slicer", 1), TableCles().cle("slicer", 1))

    def test_table_bornee(self):
        cles = TableCles()
        premiere = cles.cle("slicer", 1)
        for n in range(2, MAX_CLES + 2):
            cles.cle("slicer", n)
        self.assertEqual(len(cles.table), MAX_CLES)
        self.assertIsNone(cles.resoudre([premiere]))


class Collecte(unittest.TestCase):
    @staticmethod
    def page(total, ids):
        return {"code": 1, "pageData": {"total": total}, "data": [{"id": i} for i in ids]}

    def test_collecte_complete(self):
        collecte = CollecteIds()
        self.assertFalse(collecte.ajouter(self.page(25, range(1, 21))))
        self.assertTrue(collecte.ajouter(self.page(25, range(21, 26))))
        self.assertEqual(collecte.ids, set(range(1, 26)))

    def test_ecarts_refuses(self):
        for pages in ([self.page(25, range(1, 21)), self.page(26, range(21, 27))],
                      [self.page(25, range(1, 21)), self.page(25, range(20, 25))],
                      [self.page(25, range(1, 20))],
                      [self.page(5001, range(1, 21))],
                      [{"code": 1, "data": []}]):
            collecte = CollecteIds()
            with self.assertRaises(ValueError):
                for reponse in pages:
                    collecte.ajouter(reponse)


class Mutations(unittest.TestCase):
    def test_corps(self):
        self.assertEqual(corps_mutation("slicer", "lire", [3, 1, 3]),
                         ("/farm/message/read", {"message_ids": [1, 3], "aggregate_mode": 0}))
        self.assertEqual(corps_mutation("slicer", "effacer", [2]),
                         ("/farm/message/bulkDelete", {"message_ids": [2], "aggregate_mode": 0}))
        self.assertEqual(corps_mutation("historique", "effacer", [4, 5]), ("/v2/message/delete", {"ids": [4, 5]}))
        self.assertEqual(corps_mutation("historique", "lire", [4]), ("/v2/message/setReadById", {"id": 4}))
        for arguments in (("historique", "lire", [4, 5]), ("slicer", "archiver", [1]), ("autre", "lire", [1]),
                          ("slicer", "lire", [])):
            with self.assertRaises(ValueError):
                corps_mutation(*arguments)

    def test_confirmation(self):
        self.assertTrue(confirmee({"code": 1}))
        self.assertFalse(confirmee({"code": "1"}))
        self.assertFalse(confirmee(None))


if __name__ == "__main__":
    unittest.main()
