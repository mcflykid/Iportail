import json
import tempfile
import unittest
from pathlib import Path
from uuid import uuid4

from journal_commandes import JournalCommandes


def evenement(**changements):
    return {"id": str(uuid4()), "action": "pause", "date": 1_000,
            "resultat": "en_cours", **changements}


class JournalTest(unittest.TestCase):
    def setUp(self):
        self.temp = tempfile.TemporaryDirectory()
        self.addCleanup(self.temp.cleanup)
        self.dossier = Path(self.temp.name).resolve()
        self.journal = JournalCommandes(self.dossier, limite=2)

    def test_journal_persistant_borne_sans_identifiant_expose(self):
        premier, second, dernier = [evenement(date=i) for i in range(3)]
        for entree in (premier, second, dernier):
            self.journal.noter(entree)
        self.journal.noter({**second, "resultat": "acceptee"})
        self.assertEqual(JournalCommandes(self.dossier, limite=2).lire(), [
            {"action": "pause", "date": 2, "resultat": "incertaine"},
            {"action": "pause", "date": 1, "resultat": "acceptee"},
        ])
        self.assertEqual((self.dossier / "commandes.json").stat().st_mode & 0o777, 0o600)

    def test_refuse_champs_et_transitions_non_autorises(self):
        entree = evenement()
        self.journal.noter(entree)
        erreurs = [evenement(secret="fictif"), evenement(action="commande-inconnue"),
                   evenement(resultat="acceptee"), evenement(date=True),
                   {**entree, "action": "reprise", "resultat": "acceptee"}]
        for invalide in erreurs:
            with self.subTest(invalide=invalide), self.assertRaises(ValueError):
                self.journal.noter(invalide)
        self.assertEqual(len(self.journal.lire()), 1)

    def test_accepte_le_deplacement(self):
        self.journal.noter(evenement(action="deplacer"))
        self.assertEqual(self.journal.lire(), [
            {"action": "deplacer", "date": 1_000, "resultat": "en_cours"},
        ])

    def test_un_ancien_lancement_ne_bloque_pas_le_journal_apres_mise_a_jour(self):
        precedent = evenement(action="lancer-file-attente", resultat="acceptee")
        fichier = self.dossier / "commandes.json"
        fichier.write_text(json.dumps([precedent]))
        fichier.chmod(0o600)
        self.assertEqual(self.journal.lire(), [{"action": "lancer", "date": 1_000, "resultat": "acceptee"}])
        self.journal.noter(evenement(date=2_000))
        with self.assertRaises(ValueError):
            self.journal.noter(evenement(action=precedent["action"]))

    def test_refuse_lien_et_fichier_invalide(self):
        cible = self.dossier / "cible"
        cible.write_text("exterieur")
        fichier = self.dossier / "commandes.json"
        fichier.symlink_to(cible)
        with self.assertRaises(OSError):
            self.journal.noter(evenement())
        self.assertEqual(cible.read_text(), "exterieur")
        fichier.unlink()
        fichier.write_text("[" + " " * 65536)
        fichier.chmod(0o600)
        with self.assertRaises(ValueError):
            self.journal.noter(evenement())

    def test_refuse_repertoire_lie(self):
        vrai = self.dossier / "vrai"
        vrai.mkdir(mode=0o700)
        lien = self.dossier / "lien"
        lien.symlink_to(vrai, target_is_directory=True)
        with self.assertRaises(OSError):
            JournalCommandes(lien).noter(evenement())
        self.assertEqual(list(vrai.iterdir()), [])

    def test_refuse_le_lien_du_volume_vers_un_repertoire_exterieur(self):
        vrai = self.dossier / "vrai"
        privé = vrai / "private"
        privé.mkdir(parents=True, mode=0o700)
        lien = self.dossier / "atelier3d"
        lien.symlink_to(vrai, target_is_directory=True)
        with self.assertRaises(OSError):
            JournalCommandes(lien / "private").noter(evenement())
        self.assertEqual(list(privé.iterdir()), [])
