"""Recette du téléchargement sur un serveur HTTP local et des fichiers privés."""
from contextlib import ExitStack
from hashlib import sha256
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
import importlib.util
import json
from pathlib import Path
import tempfile
from threading import Thread
import unittest
from unittest.mock import patch


SCRIPT = Path(__file__).resolve().parents[1] / "outils/preparer-materiel-client.py"
SPEC = importlib.util.spec_from_file_location("preparer_materiel_client", SCRIPT)
INSTALLATEUR = importlib.util.module_from_spec(SPEC)
SPEC.loader.exec_module(INSTALLATEUR)

PROFIL = "const/const.py"
CERTIFICATS = (
    "anycubic_mqqt_tls_ca.crt",
    "anycubic_mqqt_tls_client.crt",
    "anycubic_mqqt_tls_client.key",
)
AMONT = {
    PROFIL: b'AC_KNOWN_SEC = "valeur-fictive"\n',
    **{"resources/" + nom: ("fichier-fictif " + nom).encode() for nom in CERTIFICATS},
}


class TestMaterielClient(unittest.TestCase):
    def setUp(self):
        ressources = ExitStack()
        self.addCleanup(ressources.close)
        dossier = ressources.enter_context(tempfile.TemporaryDirectory())
        self.vendor = Path(dossier) / "private/vendor"
        self.mqtt = self.vendor / "mqtt"
        self.client = self.vendor / "client.json"
        fichiers = AMONT.copy()
        self.fichiers = fichiers

        class Amont(BaseHTTPRequestHandler):
            def log_message(self, *_):
                pass

            def do_GET(self):
                nom = self.path.removeprefix("/")
                if nom in fichiers and fichiers[nom] is None:
                    self.close_connection = True
                    return
                contenu = fichiers.get(nom)
                self.send_response(200 if contenu is not None else 503)
                self.end_headers()
                if contenu is not None:
                    self.wfile.write(contenu)

        serveur = ressources.enter_context(ThreadingHTTPServer(("127.0.0.1", 0), Amont))
        thread = Thread(target=serveur.serve_forever)
        thread.start()
        self.addCleanup(thread.join)
        self.addCleanup(serveur.shutdown)
        ressources.enter_context(patch.object(INSTALLATEUR, "BASE", f"http://127.0.0.1:{serveur.server_port}/"))
        ressources.enter_context(patch.object(INSTALLATEUR, "EMPREINTES", {
            nom: sha256(contenu).hexdigest() for nom, contenu in AMONT.items()
        }, create=True))

    def test_installe_les_quatre_fichiers_avec_des_droits_prives(self):
        INSTALLATEUR.prepare(self.vendor, conserver_profil=True)
        self.assertEqual(json.loads(self.client.read_bytes()), {"app_secret": "valeur-fictive"})
        for nom in CERTIFICATS:
            self.assertEqual((self.mqtt / nom).read_bytes(), AMONT["resources/" + nom])
        for dossier in (self.vendor.parent, self.vendor, self.mqtt):
            self.assertEqual(dossier.stat().st_mode & 0o777, 0o700)
        for fichier in (self.client, *self.mqtt.iterdir()):
            self.assertEqual(fichier.stat().st_mode & 0o777, 0o600)

    def test_remplacement_preserve_le_profil_et_refuse_un_certificat_altere(self):
        INSTALLATEUR.prepare(self.vendor, http_seul=True)
        self.client.write_bytes(b'{"app_secret":"profil-personnalise-fictif"}')
        del self.fichiers[PROFIL]
        INSTALLATEUR.prepare(self.vendor, conserver_profil=True)
        nom = CERTIFICATS[-1]
        self.fichiers["resources/" + nom] = b"fichier-altere"
        with self.assertRaises(RuntimeError):
            INSTALLATEUR.prepare(self.vendor, conserver_profil=True)
        self.assertEqual(json.loads(self.client.read_bytes())["app_secret"], "profil-personnalise-fictif")
        for nom in CERTIFICATS:
            self.assertEqual((self.mqtt / nom).read_bytes(), AMONT["resources/" + nom])

    def test_refuse_un_profil_altere(self):
        self.fichiers[PROFIL] += b"# modification"
        with self.assertRaises(RuntimeError):
            INSTALLATEUR.prepare(self.vendor)
        self.assertFalse(self.vendor.exists())

    def test_reseau_indisponible_necrit_rien(self):
        self.fichiers["resources/" + CERTIFICATS[-1]] = None
        with self.assertRaises(OSError):
            INSTALLATEUR.prepare(self.vendor)
        self.assertFalse(self.vendor.exists())

    def test_remplacement_interrompu_retablit_les_fichiers_precedents(self):
        INSTALLATEUR.prepare(self.vendor, conserver_profil=True)
        for nom in CERTIFICATS:
            (self.mqtt / nom).write_bytes(b"ancien-fichier-fictif")

        remplacer = Path.replace
        appels = 0

        def panne_disque(path, destination):
            nonlocal appels
            appels += 1
            if appels == 2:
                raise OSError("Remplacement impossible")
            return remplacer(path, destination)

        with patch.object(Path, "replace", panne_disque), self.assertRaises(OSError):
            INSTALLATEUR.prepare(self.vendor, conserver_profil=True)

        self.assertEqual(sorted(path.name for path in self.mqtt.iterdir()), sorted(CERTIFICATS))
        for nom in CERTIFICATS:
            self.assertEqual((self.mqtt / nom).read_bytes(), b"ancien-fichier-fictif")
