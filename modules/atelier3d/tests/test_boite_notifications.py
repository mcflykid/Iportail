import asyncio
import unittest
from types import SimpleNamespace
from unittest.mock import patch

from boite_notifications import BoiteNotifications
from lecteur import Suivi

# Données fictives : le transport est simulé, rien n’est envoyé au Cloud Anycubic.
LISTE = {"code": 1, "pageData": {"total": 2}, "data": [
    {"id": 901, "task_name": "cube.gcode", "printer_list": [{"printer_id": 12, "name": "Kobra"}],
     "alarm_code": 200, "latest_time": 1767225600, "status": 0},
    {"id": 902, "task_name": "vase.gcode", "alarm_code": 1201, "status": 0},
]}


class Journal:
    def __init__(self, erreur=False):
        self.lignes = []
        self.erreur = erreur

    def noter(self, entree):
        if self.erreur:
            raise OSError("disque plein")
        self.lignes.append((entree["action"], entree["resultat"]))


class Horloge:
    def __init__(self):
        self.t = 1000.0

    def __call__(self):
        return self.t


class Transport:
    def __init__(self, reponses):
        self.reponses = reponses
        self.appels = []
        self.pendant = None

    async def __call__(self, chemin, corps):
        self.appels.append((chemin, corps))
        if self.pendant:
            self.pendant()
        reponse = self.reponses.get(chemin)
        if isinstance(reponse, list):
            reponse = reponse.pop(0)
        if isinstance(reponse, Exception):
            raise reponse
        return reponse


def creer(reponses, contexte=("compte-a",)):
    etat = {"contexte": contexte}
    transport = Transport(reponses)
    horloge = Horloge()
    boite = BoiteNotifications(transport, lambda: etat["contexte"], horloge=horloge)
    return boite, transport, etat, horloge


def lancer(coro):
    return asyncio.run(coro)


class Centre(unittest.IsolatedAsyncioTestCase):
    def suivi(self, transport):
        with patch.object(Suivi, "transport_notifications", staticmethod(transport)):
            suivi = Suivi(None)
        suivi.client = SimpleNamespace(anycubic_auth=SimpleNamespace(api_user_id=9001))
        suivi.imprimantes = {"a" * 32: {"id": 12, "name": "Atelier fictif"},
                            "b" * 32: {"id": 13, "name": "Seconde imprimante"}}
        return suivi

    async def test_collecte_sans_selection_et_changement_de_session(self):
        transport = Transport({"/farm/message/list": LISTE})
        suivi = self.suivi(transport)
        self.assertIsNone(suivi.selection)
        evenements = await suivi.lire_notifications_centre()
        self.assertEqual(len(evenements), 2)
        self.assertEqual(set(evenements[0]), {"cle", "date", "resultat"})
        self.assertRegex(evenements[0]["cle"], r"^[a-f0-9]{64}$")
        self.assertEqual(evenements[0]["resultat"], "terminee")
        self.assertEqual(await suivi.lire_notifications("a" * 32, 1), {"etat": "selection_indisponible"})
        self.assertEqual([chemin for chemin, _ in transport.appels], ["/farm/message/list"])

        suivi.notifications_centre.vider()
        self.assertEqual(await suivi.lire_notifications_centre(), evenements)
        suivi.notifications_centre.vider()
        transport.pendant = lambda: setattr(suivi, "generation_session", 1)
        self.assertEqual(await suivi.lire_notifications_centre(), [])

    async def test_mutation_apres_releve_et_revalidation_du_contexte(self):
        for changement, attendu in ((None, "acceptee"), ("selection", "rejetee"), ("session", "rejetee")):
            with self.subTest(changement=changement):
                entre = asyncio.Event()
                finir = asyncio.Event()
                bloquer = False
                transport = Transport({
                    "/farm/message/list": LISTE,
                    "/farm/message/statistics": {"code": 1, "data": {"unread_total": 2}},
                    "/farm/message/bulkDelete": {"code": 1},
                })

                async def transporter(chemin, corps):
                    if bloquer and chemin == "/farm/message/list":
                        entre.set()
                        await finir.wait()
                    return await transport(chemin, corps)

                suivi = self.suivi(transporter)
                suivi.selection = "a" * 32
                page = await suivi.lire_notifications(suivi.selection, 1)
                jeton = suivi.notifications.preparer_effacement("session", [page["notifications"][0]["cle"]])["jeton"]
                bloquer = True
                async with asyncio.TaskGroup() as groupe:
                    groupe.create_task(suivi.lire_notifications_centre())
                    await asyncio.wait_for(entre.wait(), 1)
                    mutation = groupe.create_task(suivi.mutation_notifications(
                        suivi.notifications.confirmer_effacement, "session", jeton, "EFFACER", Journal()))
                    await asyncio.sleep(0)
                    self.assertFalse(mutation.done())
                    if changement == "selection":
                        suivi.selection = "b" * 32
                    if changement == "session":
                        suivi.generation_session += 1
                    finir.set()
                self.assertEqual(mutation.result(), attendu)
                self.assertEqual(sum(chemin == "/farm/message/bulkDelete" for chemin, _ in transport.appels),
                                 attendu == "acceptee")

    async def test_le_releve_bloque_jusqu_a_l_echeance_et_le_jeton_reste_valide(self):
        transport = Transport({"/farm/message/list": LISTE, "/farm/message/bulkDelete": {"code": 1}})
        suivi = self.suivi(transport)
        suivi.selection = "a" * 32
        page = await suivi.lire_notifications(suivi.selection, 1)
        jeton = suivi.notifications.preparer_effacement("session", [page["notifications"][0]["cle"]])["jeton"]
        journal = Journal()

        async def confirmer():
            return await suivi.mutation_notifications(suivi.notifications.confirmer_effacement,
                                                     "session", jeton, "EFFACER", journal)

        with patch("lecteur.ATTENTE_RELEVE_NOTIFICATIONS", 0):
            async with suivi.notifications_centre.verrou:
                self.assertEqual(await confirmer(), "occupee")
        self.assertNotIn("/farm/message/bulkDelete", [chemin for chemin, _ in transport.appels])
        self.assertEqual(await confirmer(), "acceptee")
        self.assertEqual(await confirmer(), "occupee")
        self.assertEqual(sum(chemin == "/farm/message/bulkDelete" for chemin, _ in transport.appels), 1)

    async def test_changement_de_session_pendant_la_journalisation(self):
        transport = Transport({"/farm/message/list": LISTE, "/farm/message/read": {"code": 1}})
        suivi = self.suivi(transport)
        suivi.selection = "a" * 32
        page = await suivi.lire_notifications(suivi.selection, 1)

        class JournalChangement(Journal):
            def noter(self, entree):
                super().noter(entree)
                if entree["resultat"] == "en_cours":
                    suivi.generation_session += 1

        await suivi.mutation_notifications(suivi.notifications.marquer_lues,
                                           [page["notifications"][0]["cle"]], JournalChangement())
        self.assertNotIn("/farm/message/read", [chemin for chemin, _ in transport.appels])


class Lecture(unittest.TestCase):
    def test_slicer_et_compteur_puis_cache(self):
        boite, transport, _, horloge = creer({"/farm/message/list": LISTE,
                                               "/farm/message/statistics": {"code": 1, "data": {"unread_total": 2}}})
        page = lancer(boite.lire(1, {12: "Atelier fictif"}))
        self.assertEqual(page["etat"], "disponible")
        self.assertEqual((page["source"], page["non_lus"]), ("slicer", 2))
        self.assertEqual(page["notifications"][0]["imprimante"], "Atelier fictif")
        self.assertEqual(transport.appels[0], ("/farm/message/list", {
            "page": 1, "limit": 20, "status": -1, "aggregate_mode": 0, "update_status": 0, "keyword": ""}))
        lancer(boite.lire(1))
        self.assertEqual(len(transport.appels), 2, "relu depuis le cache")
        horloge.t += 31
        lancer(boite.lire(1))
        self.assertEqual(len(transport.appels), 4)

    def test_repli_sur_le_journal_historique(self):
        boite, transport, _, _ = creer({
            "/farm/message/list": {"code": 1, "pageData": {"total": 0}, "data": []},
            "/v2/message/getMessages": {"code": 1, "data": [{"id": 5, "title": "Print failed", "read": 0}]},
            "/v2/message/getMessageCount": {"code": 1, "data": [{"type": 1, "count": 1, "newcount": 1}]},
        })
        page = lancer(boite.lire(1))
        self.assertEqual((page["source"], page["non_lus"], page["suite"]), ("historique", 1, False))
        self.assertEqual(page["notifications"][0]["resultat"], "echec")

    def test_indisponible_et_compteur_absent(self):
        boite, _, _, _ = creer({"/farm/message/list": ValueError("panne"), "/v2/message/getMessages": ValueError("panne")})
        self.assertEqual(lancer(boite.lire(1)), {"etat": "notifications_indisponibles"})
        boite, _, _, _ = creer({"/farm/message/list": LISTE, "/farm/message/statistics": ValueError("panne")})
        self.assertIsNone(lancer(boite.lire(1))["non_lus"], "compteur inconnu plutôt que faux")

    def test_page_invalide(self):
        boite, _, _, _ = creer({})
        for numero in (0, 251, "1", True):
            with self.assertRaises(ValueError):
                lancer(boite.lire(numero))

    def test_changement_de_compte_pendant_la_lecture(self):
        boite, transport, etat, _ = creer({"/farm/message/list": LISTE,
                                            "/farm/message/statistics": {"code": 1, "data": {"unread_total": 2}}})
        transport.pendant = lambda: etat.update(contexte=("compte-b",))
        self.assertEqual(lancer(boite.lire(1)), {"etat": "selection_indisponible"})
        self.assertEqual(boite.cache, {})
        transport.pendant = None
        page = lancer(boite.lire(1))
        self.assertEqual(page["etat"], "disponible")

    def test_sans_compte(self):
        boite, transport, _, _ = creer({}, contexte=None)
        self.assertEqual(lancer(boite.lire(1)), {"etat": "selection_indisponible"})
        self.assertEqual(transport.appels, [])


class Ecritures(unittest.TestCase):
    def preparer(self, **reponses):
        boite, transport, etat, horloge = creer({"/farm/message/list": LISTE,
                                                 "/farm/message/statistics": {"code": 1, "data": {"unread_total": 2}},
                                                 **reponses})
        cles = [n["cle"] for n in lancer(boite.lire(1))["notifications"]]
        return boite, transport, etat, horloge, cles

    def test_marquer_lues_slicer(self):
        boite, transport, _, _, cles = self.preparer(**{"/farm/message/read": {"code": 1}})
        journal = Journal()
        self.assertEqual(lancer(boite.marquer_lues(cles, journal)), "acceptee")
        self.assertEqual(transport.appels[-1], ("/farm/message/read", {"message_ids": [901, 902], "aggregate_mode": 0}))
        self.assertEqual(journal.lignes, [("lire-notifications", "en_cours"), ("lire-notifications", "acceptee")])
        self.assertEqual(boite.cache, {}, "le compteur sera relu")

    def test_cle_inconnue_ou_autre_compte(self):
        boite, transport, etat, _, cles = self.preparer()
        self.assertEqual(lancer(boite.marquer_lues(["f" * 32], Journal())), "rejetee")
        boite.vider()
        self.assertEqual(lancer(boite.marquer_lues(cles, Journal())), "rejetee", "clés oubliées au changement de compte")
        self.assertNotIn("/farm/message/read", [c for c, _ in transport.appels])

    def test_journal_indisponible_rien_n_est_envoye(self):
        boite, transport, _, _, cles = self.preparer(**{"/farm/message/read": {"code": 1}})
        self.assertEqual(lancer(boite.marquer_lues(cles, Journal(erreur=True))), "journal_indisponible")
        self.assertNotIn("/farm/message/read", [c for c, _ in transport.appels])

    def test_refus_et_reponse_perdue(self):
        boite, _, _, horloge, cles = self.preparer(**{"/farm/message/read": [{"code": 0}, TimeoutError()]})
        journal = Journal()
        self.assertEqual(lancer(boite.marquer_lues(cles, journal)), "rejetee")
        self.assertEqual(lancer(boite.marquer_lues(cles, journal)), "occupee", "une écriture toutes les 3 s")
        horloge.t += 3
        self.assertEqual(lancer(boite.marquer_lues(cles, journal)), "incertaine")
        self.assertEqual(journal.lignes[-1], ("lire-notifications", "incertaine"))

    def test_echec_partiel_du_journal_historique(self):
        boite, transport, _, _ = creer({
            "/farm/message/list": ValueError("panne"),
            "/v2/message/getMessages": {"code": 1, "data": [{"id": 5}, {"id": 6}, {"id": 7}]},
            "/v2/message/getMessageCount": {"code": 1, "data": []},
            "/v2/message/setReadById": [{"code": 1}, {"code": 0}],
        })
        cles = [n["cle"] for n in lancer(boite.lire(1))["notifications"]]
        journal = Journal()
        self.assertEqual(lancer(boite.marquer_lues(cles, journal)), "partielle")
        envois = [corps for chemin, corps in transport.appels if chemin == "/v2/message/setReadById"]
        self.assertEqual(envois, [{"id": 5}, {"id": 6}], "arrêt au premier refus")
        self.assertEqual(journal.lignes[-1], ("lire-notifications", "incertaine"))


class Effacement(unittest.TestCase):
    def preparer(self, **reponses):
        boite, transport, etat, horloge = creer({"/farm/message/list": LISTE,
                                                 "/farm/message/statistics": {"code": 1, "data": {"unread_total": 2}},
                                                 "/farm/message/bulkDelete": {"code": 1}, **reponses})
        cles = [n["cle"] for n in lancer(boite.lire(1))["notifications"]]
        return boite, transport, etat, horloge, cles

    def test_selection_exacte_et_usage_unique(self):
        boite, transport, _, horloge, cles = self.preparer()
        plan = boite.preparer_effacement("s" * 64, cles[:1])
        self.assertEqual(plan["nombre"], 1)
        journal = Journal()
        self.assertEqual(lancer(boite.confirmer_effacement("s" * 64, plan["jeton"], "EFFACER", journal)), "acceptee")
        self.assertEqual(transport.appels[-1], ("/farm/message/bulkDelete", {"message_ids": [901], "aggregate_mode": 0}))
        self.assertEqual(journal.lignes[-1], ("effacer-notifications", "acceptee"))
        self.assertIsNone(boite.cles.resoudre(cles[:1]), "clé effacée oubliée")
        horloge.t += 3
        self.assertEqual(lancer(boite.confirmer_effacement("s" * 64, plan["jeton"], "EFFACER", journal)), "rejetee")

    def test_refus_de_confirmation(self):
        boite, transport, etat, horloge, cles = self.preparer()
        with self.assertRaises(ValueError):
            boite.preparer_effacement("s" * 64, ["f" * 32])
        cas = [
            ("autre session", lambda p: lancer(boite.confirmer_effacement("t" * 64, p, "EFFACER", Journal()))),
            ("saisie inexacte", lambda p: lancer(boite.confirmer_effacement("s" * 64, p, "effacer", Journal()))),
        ]
        for nom, essai in cas:
            plan = boite.preparer_effacement("s" * 64, cles)
            self.assertEqual(essai(plan["jeton"]), "rejetee", nom)
        plan = boite.preparer_effacement("s" * 64, cles)
        horloge.t += 61
        self.assertEqual(lancer(boite.confirmer_effacement("s" * 64, plan["jeton"], "EFFACER", Journal())), "rejetee")
        plan = boite.preparer_effacement("s" * 64, cles)
        etat["contexte"] = ("compte-b",)
        self.assertEqual(lancer(boite.confirmer_effacement("s" * 64, plan["jeton"], "EFFACER", Journal())), "rejetee",
                         "jeton lié au compte courant")
        self.assertNotIn("/farm/message/bulkDelete", [c for c, _ in transport.appels])

    def test_tickets_bornes(self):
        boite, _, _, _, cles = self.preparer()
        jetons = [boite.preparer_effacement("s" * 64, cles)["jeton"] for _ in range(20)]
        self.assertEqual(len(boite.tickets), 16)
        self.assertNotIn(jetons[0], boite.tickets)


class Raccord(unittest.IsolatedAsyncioTestCase):
    async def test_lecteur_vide_la_boite_et_refuse_une_autre_imprimante(self):
        from types import SimpleNamespace
        from unittest.mock import AsyncMock, patch
        from lecteur import Suivi

        suivi = Suivi(None)
        suivi.client = SimpleNamespace()
        suivi.selection = "a" * 32
        suivi.imprimantes = {"a" * 32: {"id": 12, "name": "Atelier\u202efictif"}}
        transport = AsyncMock(side_effect=[LISTE, {"code": 1, "data": {"unread_total": 2}}])
        with patch.object(suivi, "transport_notifications", transport):
            suivi.notifications.transport = transport
            self.assertEqual(await suivi.lire_notifications("b" * 32, 1), {"etat": "selection_indisponible"})
            page = await suivi.lire_notifications("a" * 32, 1)
        self.assertEqual(page["notifications"][0]["imprimante"], "Atelier fictif")
        self.assertTrue(suivi.notifications.cles.table and suivi.notifications.cache)
        await suivi.reinitialiser_session()
        self.assertEqual((suivi.notifications.cles.table, suivi.notifications.cache, suivi.notifications.tickets),
                         ({}, {}, {}))
        self.assertIsNone(suivi.contexte_notifications())

    async def test_transport_ferme(self):
        from pilotage import transmettre_message
        for chemin, corps in (("/farm/message/delete", {}), ("/v2/message/setRead", {}), ("/farm/message/read", [])):
            with self.assertRaises(ValueError):
                await transmettre_message({}, chemin, corps)


if __name__ == "__main__":
    unittest.main()
