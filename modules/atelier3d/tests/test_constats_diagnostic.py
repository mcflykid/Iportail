import unittest

from constats_diagnostic import SEUIL_CLOUD_S, SEUIL_HORLOGE_S, constats, ecart_horloge


def lire(**remplace):
    base = {"etat": "disponible", "age_cloud_s": 10, "flux_mqtt": "actif", "ecart_horloge_s": 0.4}
    return constats(**{**base, **remplace})


class Constats(unittest.TestCase):
    def test_etat_sain_sans_constat(self):
        self.assertEqual(lire(), [])
        self.assertEqual(lire(age_cloud_s=None, ecart_horloge_s=None, flux_mqtt="repos"), [])

    def test_silence_normal_entre_deux_lectures_cloud_n_est_pas_une_panne(self):
        self.assertEqual(lire(age_cloud_s=SEUIL_CLOUD_S), [])
        self.assertEqual(lire(age_cloud_s=SEUIL_CLOUD_S + 1), ["cloud_ancien"])
        # Sans lecture possible (compte refusé), l’ancienneté est déjà expliquée par l’état de connexion.
        self.assertEqual(lire(etat="session_refusee", age_cloud_s=9999), [])

    def test_flux_mqtt(self):
        self.assertEqual(lire(flux_mqtt="muet"), ["mqtt_muet"])
        self.assertEqual(lire(flux_mqtt="indisponible"), ["mqtt_indisponible"])
        self.assertEqual(lire(etat="catalogue_indisponible", flux_mqtt="indisponible"), [])

    def test_decalage_d_horloge_dans_les_deux_sens_et_valeurs_invalides(self):
        self.assertEqual(lire(ecart_horloge_s=SEUIL_HORLOGE_S), [])
        self.assertEqual(lire(ecart_horloge_s=SEUIL_HORLOGE_S + 1), ["horloge_decalee"])
        self.assertEqual(lire(ecart_horloge_s=-500), ["horloge_decalee"])
        for valeur in (float("nan"), float("inf"), "300", None):
            self.assertEqual(lire(ecart_horloge_s=valeur), [])

    def test_ecart_horloge_distingue_secondes_et_millisecondes(self):
        self.assertEqual(ecart_horloge(1_800_000_000, 1_799_999_990.5), 9.5)
        self.assertEqual(ecart_horloge(1_800_000_000_000, 1_800_000_000 - 3), 3.0)
        for valeur in (None, "1800000000", 0, 5, 9_999_999_999_999_999, float("nan")):
            self.assertIsNone(ecart_horloge(valeur, 1_800_000_000), valeur)

    def test_ecart_horloge_ne_renvoie_jamais_nan_ni_inf(self):
        for recu in (float("nan"), float("inf"), float("-inf")):
            self.assertIsNone(ecart_horloge(1_800_000_000, recu))
