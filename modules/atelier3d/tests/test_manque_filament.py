import unittest

from manque_filament import manques_filament


def bobine(pourcentage, matiere="PLA", couleurs=("#112233",), occupation="occupe"):
    mesures = {"occupation": {"valeur": occupation}, "matiere": {"valeur": matiere},
               "couleurs": {"valeur": list(couleurs)}}
    if pourcentage is not None:
        mesures["quantite_pct"] = {"valeur": pourcentage}
    return mesures


def ace(*bobines, relais=None):
    mesures = {} if relais is None else {"relais": {"valeur": relais}}
    return {0: {"mesures": mesures, "emplacements": {i: b for i, b in enumerate(bobines, 1)}}}


def besoin(position, grammes):
    return {"ams_index": position, "filament_used": grammes}


class ManquesFilament(unittest.TestCase):
    def test_reste_suffisant_ou_exact_sans_avis(self):
        self.assertEqual(manques_filament(ace(bobine(50)), [besoin(0, 500)]), [])
        self.assertEqual(manques_filament(ace(bobine(50)), [besoin(0, 100)]), [])

    def test_reste_insuffisant(self):
        self.assertEqual(manques_filament(ace(bobine(10)), [besoin(0, 125)]), [
            {"code": "filament_insuffisant", "ace": 1, "emplacement": 1, "restant_g": 100, "besoin_g": 125,
             "relais": []}])

    def test_besoins_d_un_meme_emplacement_s_additionnent(self):
        avis = manques_filament(ace(bobine(20)), [besoin(0, 120), besoin(0, 100)])
        self.assertEqual((avis[0]["restant_g"], avis[0]["besoin_g"]), (200, 220))

    def test_mesure_non_qualifiee_ou_emplacement_vide_ne_declenche_rien(self):
        self.assertEqual(manques_filament(ace(bobine(None)), [besoin(0, 900)]), [])
        self.assertEqual(manques_filament(ace(bobine(1, occupation="vide")), [besoin(0, 900)]), [])
        self.assertEqual(manques_filament(ace(bobine(150)), [besoin(0, 900)]), [])
        self.assertEqual(manques_filament(ace(bobine(float("nan"))), [besoin(0, 900)]), [])
        self.assertEqual(manques_filament({}, [besoin(0, 900)]), [])

    def test_relais_de_meme_matiere_et_couleur_complete_le_reste_seulement_si_actif(self):
        inventaire = ace(bobine(10), bobine(10), bobine(10, matiere="PETG"), bobine(10, couleurs=("#445566",)),
                         relais=True)
        # Le reste de l’emplacement 1 et de son relais (2) couvre 150 g : aucun avis.
        self.assertEqual(manques_filament(inventaire, [besoin(0, 150)]), [])
        avis = manques_filament(inventaire, [besoin(0, 250)])
        self.assertEqual((avis[0]["restant_g"], avis[0]["relais"]), (200, [2]))
        for sans_relais in (False, None):
            avis = manques_filament(ace(bobine(10), bobine(10), relais=sans_relais), [besoin(0, 150)])
            self.assertEqual((avis[0]["restant_g"], avis[0]["relais"]), (100, []))

    def test_une_bobine_deja_demandee_ne_sert_pas_de_relais(self):
        inventaire = ace(bobine(10), bobine(10), relais=True)
        avis = manques_filament(inventaire, [besoin(0, 125), besoin(1, 125)])
        self.assertEqual([(a["emplacement"], a["relais"]) for a in avis], [(1, []), (2, [])])

    def test_ligne_invalide_est_ignoree_sans_masquer_les_autres(self):
        for mauvaise in (besoin(0, -1), besoin(0, 10**9), besoin(0, "100"), besoin("0", 100),
                         besoin(0, float("nan")), "texte", None):
            self.assertEqual(manques_filament(ace(bobine(1)), [mauvaise]), [])
            avis = manques_filament(ace(bobine(1), bobine(1)), [mauvaise, besoin(1, 500)])
            self.assertEqual([a["emplacement"] for a in avis], [2])

    def test_un_relais_n_est_compte_qu_une_fois_pour_deux_besoins(self):
        inventaire = ace(bobine(10), bobine(10), bobine(30), relais=True)
        avis = manques_filament(inventaire, [besoin(0, 450), besoin(1, 450)])
        self.assertEqual([(a["emplacement"], a["relais"], a["restant_g"]) for a in avis],
                         [(1, [3], 400), (2, [], 100)])

    def test_position_globale_du_second_boitier(self):
        inventaire = {1: {"mesures": {}, "emplacements": {2: bobine(5)}}}
        self.assertEqual(manques_filament(inventaire, [besoin(5, 100)])[0]["ace"], 2)
        self.assertEqual(manques_filament(inventaire, [besoin(1, 100)]), [])
