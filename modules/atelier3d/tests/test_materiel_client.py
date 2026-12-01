"""Recette du téléchargement sur un serveur HTTP local et des fichiers privés."""
from contextlib import ExitStack
from hashlib import sha256
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
import importlib.util
import json
from pathlib import Path
import tempfile
from threading import Event, Thread
import unittest
from unittest.mock import patch
from urllib.parse import urlsplit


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
        self.volume = Path(dossier) / "atelier3d"
        self.vendor = self.volume / "private/vendor"
        self.mqtt = self.vendor / "mqtt"
        self.client = self.vendor / "client.json"
        fichiers = AMONT.copy()
        self.fichiers = fichiers
        self.requetes = requetes = []
        self.attente = attente = Event()

        class Amont(BaseHTTPRequestHandler):
            def log_message(self, *_):
                pass

            def do_GET(self):
                nom = self.path.removeprefix("/")
                requetes.append(nom)
                if fichiers.get(nom) is attente:
                    attente.wait(2)
                    return
                if isinstance(fichiers.get(nom), str):
                    self.send_response(302)
                    self.send_header("Location", fichiers[nom])
                    self.end_headers()
                    return
                if nom in fichiers and fichiers[nom] is None:
                    self.close_connection = True
                    return
                contenu = fichiers.get(nom)
                self.send_response(200 if contenu is not None else 503)
                self.end_headers()
                if contenu is not None:
                    self.wfile.write(contenu)

        serveur = ressources.enter_context(ThreadingHTTPServer(("127.0.0.1", 0), Amont))
        self.port = serveur.server_port
        thread = Thread(target=serveur.serve_forever)
        thread.start()
        self.addCleanup(thread.join)
        self.addCleanup(serveur.shutdown)
        self.source = {
            "url": "https://amont-fictif.invalid/",
            "empreintes": {nom: sha256(contenu).hexdigest() for nom, contenu in AMONT.items()},
        }
        ouvrir = INSTALLATEUR.OUVRIR_AMONT

        def transporter_localement(url, *, timeout):
            cible = urlsplit(url)
            self.assertEqual((cible.scheme, cible.hostname), ("https", "amont-fictif.invalid"))
            return ouvrir(f"http://127.0.0.1:{serveur.server_port}{cible.path}", timeout=timeout)

        ressources.enter_context(patch.dict(INSTALLATEUR.SOURCES, {INSTALLATEUR.SOURCE_ACTIVE: self.source}))
        ressources.enter_context(patch.object(INSTALLATEUR, "OUVRIR_AMONT", transporter_localement))

    def test_installe_les_quatre_fichiers_avec_des_droits_prives(self):
        INSTALLATEUR.prepare(self.volume, conserver_profil=True)
        self.assertEqual(json.loads(self.client.read_bytes()), {"app_secret": "valeur-fictive"})
        for nom in CERTIFICATS:
            self.assertEqual((self.mqtt / nom).read_bytes(), AMONT["resources/" + nom])
        for dossier in (self.vendor.parent, self.vendor, self.mqtt):
            self.assertEqual(dossier.stat().st_mode & 0o777, 0o700)
        for fichier in (self.client, *self.mqtt.iterdir()):
            self.assertEqual(fichier.stat().st_mode & 0o777, 0o600)

    def test_remplacement_preserve_le_profil_et_refuse_un_certificat_altere(self):
        INSTALLATEUR.prepare(self.volume, http_seul=True)
        self.client.write_bytes(b'{"app_secret":"profil-personnalise-fictif"}')
        del self.fichiers[PROFIL]
        INSTALLATEUR.prepare(self.volume, conserver_profil=True)
        nom = CERTIFICATS[-1]
        self.fichiers["resources/" + nom] = b"fichier-altere"
        with self.assertRaises(RuntimeError):
            INSTALLATEUR.prepare(self.volume, conserver_profil=True)
        self.assertEqual(json.loads(self.client.read_bytes())["app_secret"], "profil-personnalise-fictif")
        for nom in CERTIFICATS:
            self.assertEqual((self.mqtt / nom).read_bytes(), AMONT["resources/" + nom])

    def test_refuse_un_profil_altere(self):
        self.fichiers[PROFIL] += b"# modification"
        with self.assertRaises(RuntimeError):
            INSTALLATEUR.prepare(self.volume)
        self.assertFalse(self.vendor.exists())

    def test_le_lot_du_coffre_est_verifie_avant_de_quitter_la_memoire(self):
        lot = INSTALLATEUR.lot_coffre()
        self.assertEqual(lot["v"], 1)
        self.assertEqual(lot["mqtt"]["cle"]["sha256"], self.source["empreintes"]["resources/" + CERTIFICATS[-1]])
        self.assertEqual(set(lot["mqtt"]), {"ca", "certificat", "cle"})
        self.assertFalse(self.volume.exists())
        self.fichiers["resources/" + CERTIFICATS[-1]] = b"fichier-altere"
        with self.assertRaises(RuntimeError):
            INSTALLATEUR.lot_coffre(mqtt_seul=True)
        self.assertFalse(self.volume.exists())

    def test_reseau_indisponible_necrit_rien(self):
        self.fichiers["resources/" + CERTIFICATS[-1]] = None
        with self.assertRaises(OSError):
            INSTALLATEUR.prepare(self.volume)
        self.assertFalse(self.vendor.exists())

    def test_remplacement_interrompu_retablit_les_fichiers_precedents(self):
        INSTALLATEUR.prepare(self.volume, conserver_profil=True)
        for nom in CERTIFICATS:
            (self.mqtt / nom).write_bytes(b"ancien-fichier-fictif")

        remplacer = INSTALLATEUR.os.replace
        appels = 0

        def panne_disque(path, destination, **dossiers):
            nonlocal appels
            appels += 1
            if appels == 2:
                raise OSError("Remplacement impossible")
            return remplacer(path, destination, **dossiers)

        with patch.object(INSTALLATEUR.os, "replace", panne_disque), self.assertRaises(OSError):
            INSTALLATEUR.prepare(self.volume, conserver_profil=True)

        self.assertEqual(sorted(path.name for path in self.mqtt.iterdir()), sorted(CERTIFICATS))
        for nom in CERTIFICATS:
            self.assertEqual((self.mqtt / nom).read_bytes(), b"ancien-fichier-fictif")

    def test_refuse_la_redirection_sans_appeler_sa_destination(self):
        for hote in ("localhost", "127.0.0.1"):
            with self.subTest(hote=hote):
                self.requetes.clear()
                self.fichiers[PROFIL] = f"http://{hote}:{self.port}/autre"
                self.fichiers["autre"] = AMONT[PROFIL]
                with self.assertRaises((OSError, RuntimeError)):
                    INSTALLATEUR.prepare(self.volume)
                self.assertEqual(self.requetes, [PROFIL])
                self.assertFalse(self.vendor.exists())

    def test_refuse_un_dossier_mqtt_symbolique(self):
        self.vendor.mkdir(parents=True)
        dossier_externe = self.vendor.parents[1] / "dossier-externe"
        dossier_externe.mkdir()
        self.mqtt.symlink_to(dossier_externe, target_is_directory=True)
        with self.assertRaises((OSError, RuntimeError)):
            INSTALLATEUR.prepare(self.volume)
        self.assertFalse(self.client.exists())
        self.assertEqual(list(dossier_externe.iterdir()), [])

    def test_refuse_une_source_http_avant_la_requete(self):
        self.source["url"] = "http://amont-fictif.invalid/"
        with self.assertRaises(RuntimeError):
            INSTALLATEUR.prepare(self.volume)
        self.assertEqual(self.requetes, [])
        self.assertFalse(self.volume.exists())

    def test_refuse_une_reponse_trop_grande_meme_avec_la_bonne_empreinte(self):
        self.fichiers[PROFIL] = b"#" * (INSTALLATEUR.TAILLE_MAX + 1)
        self.source["empreintes"][PROFIL] = sha256(self.fichiers[PROFIL]).hexdigest()
        with self.assertRaises(RuntimeError):
            INSTALLATEUR.prepare(self.volume)
        self.assertFalse(self.volume.exists())

    def test_le_delai_arrete_la_lecture_avant_toute_ecriture(self):
        self.fichiers[PROFIL] = self.attente
        try:
            with patch.object(INSTALLATEUR, "DELAI", 0.1), self.assertRaises(TimeoutError):
                INSTALLATEUR.prepare(self.volume)
        finally:
            self.attente.set()
        self.assertFalse(self.volume.exists())

    def test_refuse_un_fichier_mqtt_symbolique(self):
        self.mqtt.mkdir(parents=True)
        fichier_externe = self.volume.parent / "fichier-externe"
        fichier_externe.write_bytes(b"contenu-externe-fictif")
        (self.mqtt / CERTIFICATS[-1]).symlink_to(fichier_externe)
        with self.assertRaises(OSError):
            INSTALLATEUR.prepare(self.volume)
        self.assertFalse(self.client.exists())
        self.assertEqual(list(self.mqtt.iterdir()), [self.mqtt / CERTIFICATS[-1]])
        self.assertEqual(fichier_externe.read_bytes(), b"contenu-externe-fictif")
