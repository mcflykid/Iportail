import time
import unittest
from unittest.mock import AsyncMock, Mock, patch

from lecteur import Suivi
from pilotage import transmettre_renommage
from renommage import nom_imprimante

SESSION = "b" * 64


class Journal:
    def __init__(self):
        self.lignes = []

    def noter(self, ligne):
        self.lignes.append(ligne)


class Renommage(unittest.IsolatedAsyncioTestCase):
    def test_nom_assaini(self):
        self.assertEqual(nom_imprimante("  Atelier fictif  "), "Atelier fictif")
        self.assertEqual(nom_imprimante("é" * 64), "é" * 64)
        for invalide in ("", "   ", "a" * 65, "Kobra\nS1", "Kobra‮S1", "Kobra​S1", None, 12, ["x"]):
            with self.subTest(invalide=invalide):
                self.assertIsNone(nom_imprimante(invalide))
        # Formes composée et décomposée : un seul nom.
        self.assertEqual(nom_imprimante("Atélier"), "Atélier")

    def suivi(self, nom="Atelier fictif"):
        suivi = Suivi(None)
        suivi.client = Mock()
        suivi.client._cloud_request_budget.acquire = AsyncMock()
        suivi.client._web_headers.return_value = {}
        suivi.client.anycubic_auth.get_auth_headers.return_value = {}
        suivi.etat, suivi.selection, suivi.cible = "disponible", "a" * 32, (12, None)
        suivi.imprimantes = {suivi.selection: {"id": 12, "name": nom, "device_status": 1}}
        return suivi

    @staticmethod
    def catalogue(*noms):
        reponses = [{"code": 1, "data": [{"id": 12, "name": nom, "model": "Anycubic Kobra S1"}]} for nom in noms]
        return patch("lecteur.lire_stockage", new_callable=AsyncMock, side_effect=reponses)

    async def test_prevol_relit_le_catalogue_et_refuse_un_nom_identique_ou_invalide(self):
        suivi = self.suivi()
        with self.catalogue("Atelier fictif"):
            plan = await suivi.preparer_renommage(SESSION, "  Atelier du garage ")
        self.assertEqual((plan["ancien"], plan["nom"]), ("Atelier fictif", "Atelier du garage"))
        self.assertRegex(plan["jeton"], r"^[a-f0-9]{32}$")
        with self.catalogue("Atelier fictif"):
            self.assertEqual(await suivi.preparer_renommage(SESSION, "Atelier fictif"), {})
        self.assertEqual(await suivi.preparer_renommage(SESSION, "a" * 65), {})
        # Aucune imprimante sélectionnée : rien à renommer.
        suivi.selection = None
        self.assertEqual(await suivi.preparer_renommage(SESSION, "Autre"), {})

    async def test_renommage_confirme_par_relecture(self):
        suivi, journal = self.suivi(), Journal()
        with self.catalogue("Atelier fictif"):
            plan = await suivi.preparer_renommage(SESSION, "Atelier du garage")
        with (self.catalogue("Atelier fictif", "Atelier du garage"),
              patch("lecteur.transmettre_renommage", new_callable=AsyncMock, return_value="acceptee") as envoi):
            self.assertEqual(await suivi.renommer_imprimante(SESSION, plan["jeton"], "RENOMMER", journal), "acceptee")
        envoi.assert_awaited_once_with({}, 12, "Atelier du garage")
        self.assertEqual([ligne["resultat"] for ligne in journal.lignes], ["en_cours", "acceptee"])
        # Le journal ne garde aucun nom.
        self.assertNotIn("Atelier", repr(journal.lignes))
        # Jeton à usage unique.
        self.assertEqual(await suivi.renommer_imprimante(SESSION, plan["jeton"], "RENOMMER", journal), "rejetee")

    async def test_conflit_saisie_session_et_relecture_divergente(self):
        suivi, journal = self.suivi(), Journal()
        for nom_relu, saisie, session in (("Renommée ailleurs", "RENOMMER", SESSION),
                                          ("Atelier fictif", "renommer", SESSION),
                                          ("Atelier fictif", "RENOMMER", "c" * 64)):
            with self.subTest(nom_relu=nom_relu, saisie=saisie), self.catalogue("Atelier fictif"):
                plan = await suivi.preparer_renommage(SESSION, "Atelier du garage")
            suivi.derniers_renommages = {}
            with (self.catalogue(nom_relu),
                  patch("lecteur.transmettre_renommage", new_callable=AsyncMock, return_value="acceptee") as envoi):
                self.assertEqual(await suivi.renommer_imprimante(session, plan["jeton"], saisie, journal), "rejetee")
            envoi.assert_not_awaited()
        # Accusé Cloud, mais la relecture ne montre pas le nouveau nom : résultat incertain.
        with self.catalogue("Atelier fictif"):
            plan = await suivi.preparer_renommage(SESSION, "Atelier du garage")
        with (self.catalogue("Atelier fictif", "Atelier fictif"),
              patch("lecteur.transmettre_renommage", new_callable=AsyncMock, return_value="acceptee")):
            self.assertEqual(await suivi.renommer_imprimante(SESSION, plan["jeton"], "RENOMMER", journal), "incertaine")

    async def test_jeton_expire_et_imprimante_changee(self):
        suivi, journal = self.suivi(), Journal()
        with self.catalogue("Atelier fictif"):
            plan = await suivi.preparer_renommage(SESSION, "Atelier du garage")
        suivi.selection = "d" * 32
        with patch("lecteur.transmettre_renommage", new_callable=AsyncMock) as envoi:
            self.assertEqual(await suivi.renommer_imprimante(SESSION, plan["jeton"], "RENOMMER", journal), "rejetee")
        envoi.assert_not_awaited()
        suivi = self.suivi()
        with self.catalogue("Atelier fictif"):
            plan = await suivi.preparer_renommage(SESSION, "Atelier du garage")
        suivi.tickets_renommage[plan["jeton"]] = (suivi.tickets_renommage[plan["jeton"]][0], time.monotonic() - 1,
                                                  *suivi.tickets_renommage[plan["jeton"]][2:])
        self.assertEqual(await suivi.renommer_imprimante(SESSION, plan["jeton"], "RENOMMER", journal), "rejetee")

    async def test_transmission_post_printer_info(self):
        corps = []

        async def requete(methode, endpoint, en_tetes, query=None, corps_json=None, **kwargs):
            corps.append((methode, endpoint.endpoint, kwargs.get("corps")))
            return {"code": 1, "data": None}
        with patch("pilotage._requete_cloud", side_effect=requete):
            self.assertEqual(await transmettre_renommage({}, 12, "Atelier du garage"), "acceptee")
        self.assertEqual(corps, [("POST", "/work/printer/Info", {"id": "12", "name": "Atelier du garage"})])
        for refus in ({"code": 0}, {"code": 1, "data": None, "msg": "x"} | {"code": 2}):
            with patch("pilotage._requete_cloud", new_callable=AsyncMock, return_value=refus):
                self.assertEqual(await transmettre_renommage({}, 12, "Atelier du garage"), "rejetee")
        with patch("pilotage._requete_cloud", new_callable=AsyncMock, side_effect=OSError()):
            self.assertEqual(await transmettre_renommage({}, 12, "Atelier du garage"), "incertaine")
        with self.assertRaises(ValueError):
            await transmettre_renommage({}, 12, "Kobra\nS1")

    async def test_nom_cloud_affiche_sinon_libelle_generique(self):
        suivi = self.suivi("Atelier‮fictif")
        self.assertEqual(suivi.nom_affiche(suivi.selection, 1), "Kobra S1")
        suivi.imprimantes[suivi.selection]["name"] = "Atelier fictif"
        self.assertEqual(suivi.nom_affiche(suivi.selection, 1), "Atelier fictif")
