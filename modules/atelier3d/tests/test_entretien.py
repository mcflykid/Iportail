from datetime import datetime, timezone
import json
import os
from pathlib import Path
from tempfile import TemporaryDirectory
from types import SimpleNamespace
import unittest
from unittest.mock import AsyncMock, patch

from aiohttp.test_utils import TestClient, TestServer

from entretien import CarnetEntretien, CarnetModifie, cumuls_entretien, fibre_chargee
from impressions import compteurs
from lecteur import Suivi, application


class Entretien(unittest.TestCase):
    def setUp(self):
        temporaire = TemporaryDirectory()
        self.addCleanup(temporaire.cleanup)
        self.prive = Path(temporaire.name) / "private"
        self.prive.mkdir(mode=0o700)
        self.carnet = CarnetEntretien(self.prive)
        self.cle, self.autre = "a" * 64, "b" * 64
        self.cumuls = {"heures": 125.25, "kg": 4.5}
        self.instant = 1796036400

    def lire(self, cle=None, cumuls=None, maintenant=None):
        instant = self.instant if maintenant is None else maintenant
        jour = datetime.fromtimestamp(instant, timezone.utc).date().isoformat()
        return self.carnet.lire(cle or self.cle, self.cumuls if cumuls is None else cumuls,
                               jour)

    def ecrire(self, revision, action, **champs):
        return self.carnet.modifier(self.cle, {"revision": revision, "action": action, **champs},
                                   self.cumuls, self.instant, "2026-11-30")

    @staticmethod
    def rappel(vue, identifiant):
        return next(r for r in vue["rappels"] if r["id"] == identifiant)

    def test_formats_des_cumuls_et_zero_distinct_dinconnu(self):
        for valeur, attendu in [("120", 2), ("2hour30min", 2.5), ("0", 0), ("illlisible", None),
                               ("-60", None), ("inf", None), (False, None)]:
            with self.subTest(valeur=valeur):
                self.assertEqual(cumuls_entretien(compteurs({"print_totaltime": valeur}))["heures"], attendu)
        for valeur, attendu in [("850 g", .85), ("2,4 kg", 2.4), (0, 0), ("beaucoup", None)]:
            with self.subTest(valeur=valeur):
                self.assertEqual(cumuls_entretien(compteurs({"material_used": valeur}))["kg"], attendu)

    def test_rappels_jours_heures_kg_et_compteur_remis_a_zero(self):
        vue = self.lire()
        self.assertIsNone(self.rappel(vue, "plaque-nettoyage")["ecoule"])
        vue = self.ecrire(vue["revision"], "intervention", id="plaque-nettoyage", note="Contrôle fictif",
                         heures=100, buse_remplacee=False)
        self.assertEqual(self.rappel(vue, "plaque-nettoyage")["ecoule"], 25.25)
        self.assertIsNone(self.rappel(self.lire(cumuls={"heures": 80}), "plaque-nettoyage")["ecoule"])
        vue = self.ecrire(vue["revision"], "intervention", id="tiges-y", note="", heures=None, buse_remplacee=False)
        later = self.lire(cumuls={}, maintenant=self.instant + 31 * 86400)
        self.assertEqual(self.rappel(later, "tiges-y")["etat"], "a_faire")
        vue = self.ecrire(vue["revision"], "intervention", id="coupe-filament", note="", heures=None, buse_remplacee=False)
        self.assertEqual(self.rappel(self.lire(cumuls={"kg": 7}), "coupe-filament")["etat"], "bientot")
        self.assertEqual(self.rappel(self.lire(cumuls={"kg": 7.5}), "coupe-filament")["etat"], "a_faire")

    def test_le_filament_charge_a_fibres_raccourcit_seulement_le_rappel_de_buse(self):
        def mesure(valeur):
            return {"valeur": valeur, "source": "cloud_http", "horodatage": "2026-11-30T11:00:00Z"}

        boitiers = {0: {"mesures": {"emplacement_charge": mesure(1)},
                        "emplacements": {1: {"occupation": mesure("occupe"), "matiere": mesure("PLA-CF")}}}}
        self.assertTrue(fibre_chargee(boitiers, self.instant + 1))
        self.assertFalse(fibre_chargee(boitiers, self.instant + 121))
        boitiers[0]["mesures"]["emplacement_charge"] = mesure(2)
        self.assertFalse(fibre_chargee(boitiers, self.instant + 1))
        self.ecrire(self.lire()["revision"], "intervention", id="buse-remplacement", note="", heures=0, buse_remplacee=False)
        vue = self.carnet.lire(self.cle, {"heures": 260}, "2026-11-30", fibre=True)
        rappel = self.rappel(vue, "buse-remplacement")
        self.assertEqual((rappel["intervalle"], rappel["intervalle_applique"], rappel["etat"]), (500, 250, "a_faire"))
        self.assertEqual(self.rappel(vue, "plaque-nettoyage")["intervalle_applique"], 50)
        self.assertEqual(self.rappel(self.lire(cumuls={"heures": 260}), "buse-remplacement")["etat"], "a_jour")

    def test_jour_civil_fourni_par_le_portail_pour_la_pose_et_le_calendrier(self):
        minuit_paris = int(datetime(2026, 11, 30, 23, 30, tzinfo=timezone.utc).timestamp())
        revision = self.lire()["revision"]
        vue = self.carnet.modifier(self.cle, {"revision": revision, "action": "buse",
                                             "materiau": "laiton", "diametre": .4, "pose": "2026-12-01"},
                                   self.cumuls, minuit_paris, "2026-12-01")
        self.assertEqual(vue["aujourdhui"], "2026-12-01")
        self.assertEqual(vue["buse"]["pose"], "2026-12-01")
        vue = self.carnet.modifier(self.cle, {"revision": vue["revision"], "action": "intervention",
                                             "id": "tiges-y", "note": "", "heures": None, "buse_remplacee": False},
                                   self.cumuls, minuit_paris, "2026-12-01")
        historique = self.rappel(vue, "tiges-y")["historique"]
        self.assertEqual(historique[-1]["jour"], "2026-12-01")
        vue = self.carnet.lire(self.cle, {}, "2026-12-02")
        self.assertEqual(self.rappel(vue, "tiges-y")["ecoule"], 1)

    def test_intervention_possible_avec_compteur_inconnu_ou_saisi(self):
        vue = self.lire()
        with self.assertRaises(ValueError):
            self.carnet.modifier(self.cle, {"revision": vue["revision"], "action": "intervention",
                                           "id": "plaque-nettoyage", "note": "", "heures": 100_001,
                                           "buse_remplacee": False}, {}, self.instant, "2026-11-30")
        for identifiant, heures in [("plaque-nettoyage", 110), ("coupe-filament", None)]:
            vue = self.carnet.modifier(self.cle, {"revision": vue["revision"], "action": "intervention",
                                                 "id": identifiant, "note": "Fait hors ligne", "heures": heures,
                                                 "buse_remplacee": False}, {}, self.instant, "2026-11-30")
            rappel = self.rappel(vue, identifiant)
            self.assertEqual(rappel["etat"], "inconnu")
            self.assertEqual(rappel["historique"][-1]["heures"], heures)
            self.assertIsNone(rappel["historique"][-1]["kg"])
            self.assertEqual(rappel["historique"][-1]["note"], "Fait hors ligne")
        self.assertEqual(self.rappel(self.lire(), "plaque-nettoyage")["ecoule"], 15.25)
        self.assertEqual(self.rappel(self.lire(), "coupe-filament")["etat"], "inconnu")

    def test_preferences_locales_persistantes_et_conflit_de_revision(self):
        vierge = self.lire()
        self.assertNotEqual(vierge["revision"], self.lire(self.autre)["revision"])
        vue = self.ecrire(vierge["revision"], "rappel", id=None, nom="Vérifier le plateau fictif",
                         unite="jours", intervalle=7, actif=True)
        identifiant = next(r["id"] for r in vue["rappels"] if r["nom"] == "Vérifier le plateau fictif")
        with self.assertRaises(CarnetModifie):
            self.ecrire(vierge["revision"], "retirer", id=identifiant)
        vue = self.ecrire(vue["revision"], "rappel", id=identifiant, nom="Plaque d’essai",
                         unite="heures", intervalle=25, actif=False)
        self.carnet = CarnetEntretien(self.prive)
        self.assertEqual(self.rappel(self.lire(), identifiant)["etat"], "desactive")
        self.assertNotIn(identifiant, {r["id"] for r in self.lire(self.autre)["rappels"]})
        vue = self.ecrire(vue["revision"], "retirer", id=identifiant)
        self.assertNotIn(identifiant, {r["id"] for r in vue["rappels"]})

    def test_pieces_et_intervention_de_buse_explicitement_remplacee(self):
        vue = self.ecrire(self.lire()["revision"], "buse", materiau="acier_trempe", diametre=.4, pose="origine")
        vue = self.ecrire(vue["revision"], "plateau", type="pei_lisse", pose="2026-11-30")
        self.assertEqual(vue["plateau"]["pose"], "2026-11-30")
        self.assertEqual(vue["buse"]["heures_usage"], 125.25)
        vue = self.ecrire(vue["revision"], "intervention", id="buse-remplacement", note="Vérifiée",
                         heures=None, buse_remplacee=False)
        self.assertEqual(vue["buse"]["pose"], "origine")
        vue = self.ecrire(vue["revision"], "intervention", id="buse-remplacement", note="Changée",
                         heures=None, buse_remplacee=True)
        self.assertEqual(vue["buse"]["pose"], "2026-11-30")
        self.assertEqual(vue["buse"]["heures_usage"], 0)

    def test_entrees_invalides_ne_modifient_pas_le_carnet(self):
        revision = self.lire()["revision"]
        for action, champs in [
            ("intervention", {"id": "buse-remplacement", "note": "", "heures": 999, "buse_remplacee": False}),
            ("buse", {"materiau": "autre", "diametre": 0.02, "pose": "origine"}),
            ("plateau", {"type": "pei_lisse", "pose": "2026-02-31"}),
            ("rappel", {"id": None, "nom": "Test", "unite": "kg", "intervalle": 0, "actif": True}),
            ("retirer", {"id": "tiges-y", "chemin": "../test"}),
        ]:
            with self.subTest(action=action), self.assertRaises(ValueError):
                self.ecrire(revision, action, **champs)
        self.assertEqual(self.lire()["revision"], revision)
        self.assertEqual(list(self.prive.iterdir()), [])

    def test_un_carnet_ecrit_avant_le_jour_civil_reste_lisible_et_modifiable(self):
        # Format de #483 : les interventions n’ont pas de « jour », déduit de l’instant en UTC.
        ancien = {"version": 1, "machines": {self.cle: {
            "revision": "c" * 32, "buse": None, "plateau": None, "rappels": {
                "tiges-y": {"nom": "Entretenir les tiges de l’axe Y", "intervalle": 30, "unite": "jours",
                            "actif": True, "historique": [
                                {"instant": 1795132800, "heures": None, "kg": None, "note": "Graissage fictif"}]}}}}}
        descripteur = os.open(self.prive / "entretien.json", os.O_WRONLY | os.O_CREAT | os.O_EXCL, 0o600)
        with os.fdopen(descripteur, "w") as fichier:
            json.dump(ancien, fichier)
        vue = self.lire()
        self.assertEqual(self.rappel(vue, "tiges-y")["ecoule"], 10)
        vue = self.ecrire(vue["revision"], "intervention", id="tiges-y", note="", heures=None, buse_remplacee=False)
        historique = json.loads((self.prive / "entretien.json").read_text())["machines"][self.cle]["rappels"]["tiges-y"]["historique"]
        self.assertEqual([evenement["jour"] for evenement in historique], ["2026-11-20", "2026-11-30"])
        self.assertEqual(self.rappel(vue, "tiges-y")["ecoule"], 0)


class APIEntretien(unittest.IsolatedAsyncioTestCase):
    def test_le_carnet_est_lie_a_la_machine_suivie_et_au_compte(self):
        suivi = Suivi(None)
        suivi.etat, suivi.selection, suivi.cible = "disponible", "a" * 32, (12, None)
        suivi.client = SimpleNamespace(revision=0, anycubic_auth=SimpleNamespace(api_user_id=314))
        cle = suivi.cle_entretien(suivi.selection)
        self.assertRegex(cle, r"^[a-f0-9]{64}$")
        self.assertIsNone(suivi.cle_entretien("b" * 32))
        suivi.client.anycubic_auth.api_user_id = 315
        self.assertNotEqual(suivi.cle_entretien(suivi.selection), cle)
        suivi.etat = "session_refusee"
        self.assertIsNone(suivi.cle_entretien(suivi.selection))

    async def test_le_carnet_local_reste_utilisable_sans_commandes(self):
        cible = {"imprimante": "a" * 32, "jour": "2026-11-30", "instant": "1796036400"}
        with TemporaryDirectory() as temporaire:
            (Path(temporaire) / "private").mkdir(mode=0o700)
            with patch.dict(os.environ, {"ATELIER3D_DONNEES": temporaire, "ATELIER3D_COMMANDES": "0"}), \
                    patch.object(Suivi, "cle_entretien", lambda _, ref: "a" * 64 if ref == cible["imprimante"] else None), \
                    patch.object(Suivi, "lecture_cloud", new_callable=AsyncMock) as lire_cloud:
                async with TestClient(TestServer(await application())) as client:
                    async with client.get("/entretien", params=cible) as reponse:
                        self.assertEqual(reponse.status, 200)
                        vue = await reponse.json()
                    demande = {"action": "rappel", "revision": vue["revision"], "id": None, "nom": "Inspection fictive",
                               "unite": "jours", "intervalle": 30, "actif": True}
                    async with client.post("/entretien/modifier", params=cible, json=demande) as reponse:
                        self.assertEqual(reponse.status, 200)
                        self.assertTrue(any(r["nom"] == "Inspection fictive" for r in (await reponse.json())["rappels"]))
                    async with client.post("/entretien/modifier", params=cible, json=demande) as reponse:
                        self.assertEqual(reponse.status, 409)
                    async with client.get("/entretien", params={**cible, "imprimante": "b" * 32}) as reponse:
                        self.assertEqual(reponse.status, 404)
                    async with client.get("/entretien", params={**cible, "jour": "2026-02-31"}) as reponse:
                        self.assertEqual(reponse.status, 400)
                lire_cloud.assert_not_awaited()
