"""Notes de micrologiciel : pages fictives, aucun accès réseau réel."""

import asyncio
import socket
import unittest
from unittest.mock import patch

from anycubic.http_transport import ResolveurPublic
import notes_micrologiciel as notes
from notes_micrologiciel import ErreurNotes, NotesMicrologiciel, analyser_page_wiki, notes_cloud, telecharger_page

URL = notes.PAGE_KOBRA_S1
PRIVEE = ".".join(["10", "1", "2", "3"])
PAGE = """<html><head><script>var x = "V9.9.9.9";</script></head><body>
<div updated-at="2026-01-15T10:00:00.000Z"><template slot="contents"><div>
<h2><a href="#a">¶</a> <strong>Mise à jour</strong></h2><p>Étape sans rapport.</p>
<h3>V1.2.3.4</h3>
<p>1.Premier changement &amp; correctif.</p>
<p>&nbsp;</p>
<p>2.Second <b>changement</b>.<script>alert(1)</script></p>
<h3>V1.2.0.0</h3><ul><li>Ancienne version fictive.</li></ul>
</div></template></div></body></html>"""


class FauxFlux:
    def __init__(self, blocs):
        self.blocs = blocs

    async def iter_chunked(self, _):
        for bloc in self.blocs:
            yield bloc


class FausseReponse:
    def __init__(self, statut=200, corps=(b"<html></html>",), entetes=None, type_contenu="text/html", pause=0):
        self.status = statut
        self.headers = entetes or {}
        self.content_type = type_contenu
        self.content = FauxFlux(list(corps))
        self.pause = pause

    async def __aenter__(self):
        if self.pause:
            await asyncio.sleep(self.pause)
        return self

    async def __aexit__(self, *_):
        return False


class FausseSession:
    def __init__(self, reponses):
        self.reponses = list(reponses)
        self.urls = []

    def get(self, url, **options):
        assert options["allow_redirects"] is False
        self.urls.append(str(url))
        return self.reponses.pop(0)

    async def __aenter__(self):
        return self

    async def __aexit__(self, *_):
        return False


def fabrique(*reponses):
    session = FausseSession(reponses)
    hotes = []

    def creer(hote):
        hotes.append(hote)
        return session
    creer.session, creer.hotes = session, hotes
    return creer


class Analyse(unittest.TestCase):
    def test_page_de_wiki_en_texte_seul(self):
        versions, date = analyser_page_wiki(PAGE)
        self.assertEqual(versions["1.2.3.4"], ["1.Premier changement & correctif.", "2.Second changement."])
        self.assertEqual(versions["1.2.0.0"], ["Ancienne version fictive."])
        self.assertEqual(date, "2026-01-15")
        self.assertNotIn("9.9.9.9", versions)
        self.assertNotIn("<", str(versions))
        self.assertNotIn("alert", str(versions))

    def test_notes_cloud_html_reduit_en_lignes(self):
        r = notes_cloud({"update_desc": "<p>Un <i>changement</i></p><script>x()</script><p>Deux</p>",
                         "update_date": 1_767_225_600_000, "force_update": "1"})
        self.assertEqual(r, {"lignes": ["Un changement", "Deux"], "publie": "2026-01-01", "obligatoire": True})
        self.assertEqual(notes_cloud(None)["lignes"], [])

    def test_bornes(self):
        lignes = "".join(f"<p>{'x' * 50}</p>" for _ in range(200))
        self.assertEqual(len(notes_cloud({"update_desc": lignes})["lignes"]), notes.LIGNES_MAX)
        longue = notes_cloud({"update_desc": "<p>" + "y" * 5000 + "</p>"})["lignes"]
        self.assertEqual(len(longue[0]), notes.LIGNE_MAX)


class Hotes(unittest.TestCase):
    def test_liste_fixe_https_seulement(self):
        self.assertTrue(notes.url_admise(URL))
        for mauvaise in ("http://wiki.anycubic.com/x", "https://exemple.invalid/x", "https://wiki.anycubic.com.exemple.invalid/",
                         "https://utilisateur" + chr(64) + "wiki.anycubic.com/x", "https://wiki.anycubic.com:8443/x",
                         "https://wiki.anycubic.com/../x", "https://127.0.0.1/", "ftp://wiki.anycubic.com/", None):
            with self.subTest(mauvaise=mauvaise):
                self.assertFalse(notes.url_admise(mauvaise))


class Telechargement(unittest.IsolatedAsyncioTestCase):
    async def test_refus_d_un_hote_hors_liste_sans_connexion(self):
        creer = fabrique()
        with self.assertRaises(ErreurNotes) as e:
            await telecharger_page("https://exemple.invalid/page", fabrique=creer)
        self.assertEqual(e.exception.code, "hote_refuse")
        self.assertEqual(creer.hotes, [])

    async def test_page_valide(self):
        creer = fabrique(FausseReponse(corps=(b"<p>a</p>", b"<p>b</p>")))
        self.assertEqual(await telecharger_page(URL, fabrique=creer), "<p>a</p><p>b</p>")
        self.assertEqual(creer.hotes, ["wiki.anycubic.com"])

    async def test_redirection_vers_un_hote_interdit_refusee(self):
        creer = fabrique(FausseReponse(302, entetes={"Location": "https://exemple.invalid/ailleurs"}))
        with self.assertRaises(ErreurNotes) as e:
            await telecharger_page(URL, fabrique=creer)
        self.assertEqual(e.exception.code, "hote_refuse")
        self.assertEqual(creer.hotes, ["wiki.anycubic.com"])

    async def test_redirection_vers_http_ou_boucle_refusee(self):
        for cible in ("http://wiki.anycubic.com/x", "https://127.0.0.1/x", "//exemple.invalid/x"):
            with self.subTest(cible=cible), self.assertRaises(ErreurNotes):
                await telecharger_page(URL, fabrique=fabrique(FausseReponse(301, entetes={"Location": cible})))

    async def test_redirection_interne_controlee_puis_suivie(self):
        creer = fabrique(FausseReponse(301, entetes={"Location": "/en/autre"}), FausseReponse(corps=(b"ok",)))
        self.assertEqual(await telecharger_page(URL, fabrique=creer), "ok")
        self.assertEqual(creer.session.urls[1], "https://wiki.anycubic.com/en/autre")

    async def test_boucle_de_redirections_bornee(self):
        reponses = [FausseReponse(302, entetes={"Location": "/a"}) for _ in range(5)]
        with self.assertRaises(ErreurNotes) as e:
            await telecharger_page(URL, fabrique=fabrique(*reponses))
        self.assertEqual(e.exception.code, "redirection_refusee")

    async def test_depassement_de_taille(self):
        gros = b"x" * (notes.TAILLE_PAGE_MAX // 2 + 1)
        with self.assertRaises(ErreurNotes) as e:
            await telecharger_page(URL, fabrique=fabrique(FausseReponse(corps=(gros, gros))))
        self.assertEqual(e.exception.code, "trop_grand")
        with self.assertRaises(ErreurNotes) as e:
            await telecharger_page(URL, fabrique=fabrique(FausseReponse(
                entetes={"Content-Length": str(notes.TAILLE_PAGE_MAX + 1)})))
        self.assertEqual(e.exception.code, "trop_grand")

    async def test_depassement_de_delai(self):
        with self.assertRaises(ErreurNotes) as e:
            await telecharger_page(URL, fabrique=fabrique(FausseReponse(pause=1)), delai=0.05)
        self.assertEqual(e.exception.code, "delai")

    async def test_reponse_inattendue(self):
        for reponse in (FausseReponse(404), FausseReponse(type_contenu="application/octet-stream")):
            with self.assertRaises(ErreurNotes) as e:
                await telecharger_page(URL, fabrique=fabrique(reponse))
            self.assertEqual(e.exception.code, "reponse_inattendue")


class Resolution(unittest.IsolatedAsyncioTestCase):
    class Faux:
        def __init__(self, adresses):
            self.adresses = adresses

        async def resolve(self, host, port=0, family=socket.AF_UNSPEC):
            return [{"host": a, "port": port, "family": socket.AF_INET, "proto": 0, "flags": 0, "hostname": host}
                    for a in self.adresses]

        async def close(self):
            pass

    async def test_adresses_non_publiques_refusees_apres_resolution(self):
        for adresse in ("127.0.0.1", "10.0.0.5", "192.168.1.2", "169.254.1.1", "::1", "fe80::1", "0.0.0.0", "::ffff:10.0.0.1"):
            with self.subTest(adresse=adresse):
                filtre = ResolveurPublic(self.Faux([adresse]), "wiki.anycubic.com")
                with self.assertRaises(OSError):
                    await filtre.resolve("wiki.anycubic.com", 443)

    async def test_une_adresse_privee_parmi_d_autres_refuse_tout(self):
        filtre = ResolveurPublic(self.Faux(["93.184.216.34", "10.0.0.1"]), "wiki.anycubic.com")
        with self.assertRaises(OSError):
            await filtre.resolve("wiki.anycubic.com", 443)

    async def test_telechargement_refuse_si_le_dns_renvoie_une_adresse_privee(self):
        # La vraie session est utilisée : le résolveur factice renvoie une adresse privée, la connexion n'a pas lieu.
        with patch.object(notes.aiohttp, "ThreadedResolver", lambda: self.Faux([PRIVEE])):
            with self.assertRaises(ErreurNotes) as e:
                await telecharger_page(URL, delai=3)
        self.assertEqual(e.exception.code, "reseau")
        self.assertNotIn(PRIVEE, str(e.exception))

    async def test_session_publique_verifie_le_tls_et_ignore_l_environnement(self):
        async with notes.session_publique("wiki.anycubic.com") as session:
            self.assertIsInstance(session.connector._resolver, ResolveurPublic)
            self.assertFalse(session.trust_env)
            self.assertEqual(session.connector._ssl.verify_mode.name, "CERT_REQUIRED")
            self.assertTrue(session.connector._ssl.check_hostname)


class Assemblage(unittest.IsolatedAsyncioTestCase):
    def setUp(self):
        self.t = 0
        self.appels = []

    async def lire_page(self, url):
        self.appels.append(url)
        return PAGE

    def service(self, lire_page=None):
        return NotesMicrologiciel(lire_page or self.lire_page, horloge=lambda: self.t)

    async def test_cloud_d_abord_puis_wiki_pour_la_version_installee(self):
        r = await self.service().assembler("Anycubic Kobra S1", {
            "firmware_version": "1.2.0.0", "available_version": "V1.2.3.4",
            "update_desc": "<p>Note du Cloud fictive</p>", "force_update": True})
        self.assertEqual([(n["role"], n["source"]) for n in r["notes"]], [("disponible", "cloud"), ("actuelle", "wiki")])
        self.assertEqual(r["notes"][1]["lignes"], ["Ancienne version fictive."])
        self.assertTrue(r["obligatoire"])
        self.assertFalse(r["wiki_indisponible"])

    async def test_repli_sur_le_wiki_sans_notes_cloud(self):
        r = await self.service().assembler("Kobra S1", {"firmware_version": "1.2.0.0", "available_version": "1.2.3.4"})
        self.assertEqual([(n["role"], n["source"]) for n in r["notes"]], [("disponible", "wiki"), ("actuelle", "wiki")])
        self.assertEqual(r["notes"][0]["publie"], "2026-01-15")

    async def test_modele_sans_page_ne_fait_aucune_requete(self):
        r = await self.service().assembler("Autre machine", {"firmware_version": "1.2.0.0"})
        self.assertEqual((r["notes"], self.appels, r["wiki_indisponible"]), ([], [], False))

    async def test_page_en_echec_signalee_sans_detail(self):
        async def echec(_):
            raise ErreurNotes("reseau")
        r = await self.service(echec).assembler("Kobra S1", {"firmware_version": "1.2.0.0"})
        self.assertTrue(r["wiki_indisponible"])
        self.assertEqual(r["notes"], [])

    async def test_cache_de_page_avec_expiration(self):
        service = self.service()
        for _ in range(3):
            await service.journal_wiki(URL)
        self.assertEqual(len(self.appels), 1)
        self.t += notes.TTL_PAGE_S - 1
        await service.journal_wiki(URL)
        self.assertEqual(len(self.appels), 1)
        self.t += 2
        await service.journal_wiki(URL)
        self.assertEqual(len(self.appels), 2)

    async def test_echec_garde_courte_duree_sans_marteler_le_wiki(self):
        n = 0

        async def echec(_):
            nonlocal n
            n += 1
            raise ErreurNotes("delai")
        service = self.service(echec)
        for _ in range(4):
            self.assertIsNone(await service.journal_wiki(URL))
        self.assertEqual(n, 1)
        self.t += notes.TTL_ECHEC_S + 1
        await service.journal_wiki(URL)
        self.assertEqual(n, 2)

    async def test_resultat_garde_puis_expire(self):
        service = self.service()
        lectures = 0

        async def firmware():
            nonlocal lectures
            lectures += 1
            return {"firmware_version": "1.2.0.0"}
        await service.lire("k", "Kobra S1", firmware)
        await service.lire("k", "Kobra S1", firmware)
        self.assertEqual(lectures, 1)
        self.t += notes.TTL_RESULTAT_S + 1
        await service.lire("k", "Kobra S1", firmware)
        self.assertEqual(lectures, 2)

    async def test_requetes_simultanees_partagent_une_seule_lecture(self):
        service = self.service()
        await asyncio.gather(*(service.journal_wiki(URL) for _ in range(5)))
        self.assertEqual(len(self.appels), 1)


if __name__ == "__main__":
    unittest.main()
