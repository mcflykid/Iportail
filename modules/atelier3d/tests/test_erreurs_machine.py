import unittest

from releves import Releves


class ErreursMachine(unittest.TestCase):
    def test_code_alerte_avant_le_filtrage_et_sans_contenu_brut(self):
        heure = "2026-11-30T16:00:00.000Z"
        releves = Releves(lambda: heure)
        actif = {"device_status": 1, "is_printing": 2}
        releves.cloud(actif, {"project": {"id": 7}})
        releves.mqtt({"code": 10107, "msg": "Donnée fictive à écarter", "data": {"taskid": "7"}})
        alerte = releves.machine["erreur_machine"]
        self.assertEqual(alerte, {"valeur": {"code": 10107, "tache": True},
                                 "source": "cloud_mqtt", "horodatage": heure})
        heure = "2026-11-30T16:01:00.000Z"
        releves.mqtt({"code": 10107, "data": {"taskid": 7}})
        releves.mqtt({"code": 200})
        releves.mqtt({"code": 10347})
        self.assertEqual(releves.machine["erreur_machine"], alerte)
        releves.mqtt({"code": 12001})
        self.assertEqual(releves.machine["erreur_machine"]["valeur"], {"code": 12001, "tache": False})

    def test_erreur_dune_autre_tache_et_changement_de_selection(self):
        releves = Releves()
        entree = {"device_status": 1, "is_printing": 2}
        releves.cloud(entree, {"project": {"id": 7}})
        releves.mqtt({"code": 10107, "data": {"taskid": 8}})
        self.assertNotIn("erreur_machine", releves.machine)
        releves.mqtt({"code": 10107, "data": {"taskid": 7}})
        self.assertIn("erreur_machine", releves.machine)
        releves.cloud(entree, {"project": {"id": 8}})
        self.assertNotIn("erreur_machine", releves.machine)

    def test_le_meme_code_apres_une_reprise_confirmee_cree_un_episode(self):
        heure = "2026-11-30T16:00:00.000Z"
        releves = Releves(lambda: heure)
        releves.cloud({"device_status": 1, "is_printing": 2}, {"project": {"id": 7}})
        releves.mqtt({"code": 10107, "data": {"taskid": 7}})
        heure = "2026-11-30T16:01:00.000Z"
        reprise = {"type": "print", "action": "resume", "state": "resumed", "data": {"taskid": 7}}
        releves.mqtt({**reprise, "code": 500})
        releves.mqtt({**reprise, "data": {"taskid": 8}})
        self.assertIn("erreur_machine", releves.machine)
        releves.mqtt(reprise)
        self.assertNotIn("erreur_machine", releves.machine)
        releves.mqtt({"code": 10107, "data": {"taskid": 7}})
        self.assertEqual(releves.machine["erreur_machine"]["horodatage"], heure)
