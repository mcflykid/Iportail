"""Notes de version : cloud, wiki officiel, secours du dépôt, phrase de repli. Aucun appel réseau réel."""

import asyncio
import unittest
from types import SimpleNamespace

from aiohttp import web
from aiohttp.test_utils import TestServer

from imprimante import printer_engine as adapter
from imprimante.release_notes import (
    WIKI_PAGES,
    ReleaseNotes,
    fetch_wiki_page,
    load_fallback,
    parse_wiki_page,
)

PAGE = """<html><head><script>var x = "V9.9.9.9";</script></head><body>
<div page-id="1" updated-at="2026-06-25T01:43:52.508Z"><template slot="contents"><div>
<h2 class="toc-header" id="a"><a href="#a">¶</a> <strong>2. Update the firmware</strong></h2>
<p>Étape sans rapport.</p>
<h3 class="toc-header" id="v1"><a href="#v1">¶</a> V2.9.0.1</h3>
<p>1.Premier changement &amp; correctif.</p>
<p>&nbsp;</p>
<p>2.Second changement.<script>alert(1)</script></p>
<h3 class="toc-header" id="v0"><a href="#v0">¶</a> V2.8.0.0</h3>
<p>Ancienne version.</p>
</div></template></div></body></html>"""
KOBRA = "Anycubic Kobra S1"


class Fetcher:
    """Lecteur de page simulé : compte les appels et peut échouer."""

    def __init__(self, page=PAGE, error=None):
        """Garde la page à renvoyer ou l'erreur à lever."""
        self.page, self.error, self.urls = page, error, []

    async def __call__(self, url):
        """Enregistre l'adresse demandée puis renvoie la page ou lève l'erreur."""
        self.urls.append(url)
        if self.error:
            raise self.error
        return self.page


async def settle():
    """Laisse les tâches de fond du module finir."""
    for _ in range(5):
        await asyncio.sleep(0)


class ParseTests(unittest.TestCase):
    """La page du wiki est lue titre par titre, sans HTML ni scripts."""

    def test_reads_requested_version_and_page_date(self):
        """Le texte de la version est nettoyé et la date de la page est lue."""
        text, updated = parse_wiki_page(PAGE, "2.9.0.1")
        self.assertEqual(text, "1.Premier changement & correctif.\n2.Second changement.")
        self.assertEqual(updated, 1782351832)

    def test_unknown_version_gives_nothing(self):
        """Une version absente de la page ne produit aucun texte inventé."""
        self.assertIsNone(parse_wiki_page(PAGE, "2.9.9.9"))
        self.assertIsNone(parse_wiki_page(PAGE, "9.9.9.9"))
        self.assertIsNone(parse_wiki_page("<html>rien</html>", "2.9.0.1"))

    def test_repository_fallback_covers_latest_kobra_s1(self):
        """Le fichier de secours contient la version la plus récente et reste vide pour l'ACE."""
        data = load_fallback()
        self.assertIn("2.7.2.7", data[KOBRA]["versions"])
        self.assertTrue(data[KOBRA]["source_url"].startswith(WIKI_PAGES["kobra s1"]))
        self.assertEqual(data["ACE 2 Pro"]["versions"], {})


class LookupTests(unittest.IsolatedAsyncioTestCase):
    """Ordre des sources : cloud, wiki, secours, phrase de repli (texte vide)."""

    async def test_cloud_text_is_shown_alone_without_any_fetch(self):
        """Quand le cloud donne un texte, le wiki n'est pas interrogé."""
        fetch = Fetcher()
        notes = ReleaseNotes(fetch=fetch, fallback={})
        note = notes.lookup(
            KOBRA, "2.9.0.1", {"text": "Texte du cloud", "published": 5, "required": True}
        )
        await settle()
        self.assertEqual(
            (note["text"], note["source"], note["required"]), ("Texte du cloud", "cloud", True)
        )
        self.assertEqual(fetch.urls, [])

    async def test_cloud_text_is_remembered_for_the_installed_version(self):
        """Le texte lu pour une version proposée sert encore une fois cette version installée."""
        notes = ReleaseNotes(fetch=Fetcher(), fallback={})
        notes.lookup(KOBRA, "2.9.0.1", {"text": "Texte du cloud"})
        self.assertEqual(notes.lookup(KOBRA, "2.9.0.1")["text"], "Texte du cloud")

    async def test_wiki_text_follows_when_cloud_is_empty(self):
        """Cloud vide : le texte du wiki apparaît dès la lecture faite, avec sa source."""
        fetch = Fetcher()
        notes = ReleaseNotes(fetch=fetch, fallback={})
        self.assertEqual(notes.lookup(KOBRA, "2.9.0.1", {"text": ""})["text"], "")
        await settle()
        note = notes.lookup(KOBRA, "2.9.0.1", {"text": "", "required": False})
        self.assertEqual(note["source"], "wiki")
        self.assertIn("Premier changement", note["text"])
        self.assertEqual(note["source_url"], WIKI_PAGES["kobra s1"])
        self.assertEqual(note["source_date"], 1782351832)
        self.assertEqual(fetch.urls, [WIKI_PAGES["kobra s1"]])

    async def test_one_call_per_version(self):
        """Des lectures répétées de l'état ne relancent pas le wiki, succès ou version absente."""
        fetch = Fetcher()
        notes = ReleaseNotes(fetch=fetch, fallback={})
        for _ in range(3):
            notes.lookup(KOBRA, "2.9.0.1")
            notes.lookup(KOBRA, "2.7.7.7")
            await settle()
        self.assertEqual(len(fetch.urls), 2)

    async def test_unreachable_wiki_uses_repository_fallback_then_retries_after_a_day(self):
        """Wiki injoignable : secours du dépôt ; l'échec est mémorisé 24 h, puis une nouvelle tentative a lieu."""
        now = [1000.0]
        fetch = Fetcher(error=OSError("hors ligne"))
        fallback = {
            KOBRA: {
                "source_url": WIKI_PAGES["kobra s1"],
                "source_date": "2026-06-25",
                "versions": {"2.9.0.1": "Texte de secours"},
            }
        }
        notes = ReleaseNotes(fetch=fetch, fallback=fallback, clock=lambda: now[0])
        for _ in range(3):
            note = notes.lookup(KOBRA, "2.9.0.1")
            await settle()
        self.assertEqual((note["text"], note["source"]), ("Texte de secours", "depot"))
        self.assertEqual(note["source_date"], 1782345600)
        self.assertEqual(len(fetch.urls), 1)
        now[0] += 24 * 3600 + 1
        notes.lookup(KOBRA, "2.9.0.1")
        await settle()
        self.assertEqual(len(fetch.urls), 2)

    async def test_nothing_known_gives_empty_note_for_the_fallback_sentence(self):
        """Ni cloud, ni wiki, ni secours : texte vide, l'interface affiche « Anycubic ne publie pas de notes »."""
        notes = ReleaseNotes(fetch=Fetcher(error=ValueError("x")), fallback={})
        note = notes.lookup(KOBRA, "2.9.0.1", {"text": "", "required": True})
        await settle()
        self.assertEqual((note["text"], note["source"], note["required"]), ("", None, True))

    async def test_ace_never_reads_the_wiki(self):
        """Aucune page officielle n'existe pour l'ACE : cloud seul, sinon texte vide."""
        fetch = Fetcher()
        notes = ReleaseNotes(fetch=fetch, fallback=load_fallback())
        self.assertEqual(notes.lookup("ACE", "1.1.37", {"text": ""})["text"], "")
        self.assertEqual(notes.lookup("ACE", "1.1.37", {"text": "Notes ACE"})["text"], "Notes ACE")
        await settle()
        self.assertEqual(fetch.urls, [])

    async def test_missing_version_gives_empty_note(self):
        """Une version inconnue ne déclenche aucune lecture."""
        fetch = Fetcher()
        notes = ReleaseNotes(fetch=fetch, fallback={})
        self.assertEqual(notes.lookup(KOBRA, None)["text"], "")
        self.assertEqual(notes.lookup(None, "2.9.0.1")["text"], "")
        await settle()
        self.assertEqual(fetch.urls, [])


class StatusTests(unittest.IsolatedAsyncioTestCase):
    """L'état envoyé au navigateur porte les notes de l'imprimante et de l'ACE."""

    async def test_snapshot_exposes_proposed_and_installed_notes(self):
        """Imprimante : cloud pour la proposée, secours pour l'installée ; ACE : cloud ou vide."""
        engine = adapter.Engine()
        engine.printer = SimpleNamespace(
            id=1,
            key="fixture",
            machine_name=KOBRA,
            multi_color_box=[],
            fw_version=SimpleNamespace(
                firmware_version="2.7.2.7",
                available_version="2.7.3.0",
                update_available=True,
                is_updating=False,
                _update_desc="Texte cloud",
                _update_date=None,
                _force_update=None,
            ),
            multi_color_box_fw_version=[
                SimpleNamespace(
                    firmware_version="1.1.36",
                    available_version="1.1.37",
                    update_available=True,
                    total_progress=False,
                    is_updating=False,
                    _update_desc="",
                    _update_date=None,
                    _force_update=None,
                )
            ],
        )
        printer = engine.snapshot()["printer"]
        self.assertEqual(
            (printer["firmware_notes"]["text"], printer["firmware_notes"]["source"]),
            ("Texte cloud", "cloud"),
        )
        self.assertEqual(printer["firmware_current_notes"]["source"], "depot")
        self.assertIn("Optimized", printer["firmware_current_notes"]["text"])
        ace = printer["ace_updates"][0]
        self.assertEqual(ace["notes"]["text"], "")
        self.assertEqual(ace["current_notes"]["text"], "")


class FetchTests(unittest.IsolatedAsyncioTestCase):
    """La lecture réelle est testée sur un serveur local, jamais sur le site d'Anycubic."""

    async def serve(self, handler):
        """Démarre un serveur local qui répond avec `handler`."""
        app = web.Application()
        app.router.add_get("/page", handler)
        server = TestServer(app)
        await server.start_server()
        self.addAsyncCleanup(server.close)
        return str(server.make_url("/page"))

    async def test_reads_html_page_without_credentials(self):
        """Une page HTML est lue, sans en-tête d'identification."""
        seen = {}

        async def handler(request):
            seen.update(request.headers)
            return web.Response(text="<p>ok</p>", content_type="text/html")

        self.assertEqual(await fetch_wiki_page(await self.serve(handler)), "<p>ok</p>")
        self.assertNotIn("Authorization", seen)
        self.assertNotIn("Cookie", seen)

    async def test_refuses_errors_redirects_and_non_html(self):
        """Une erreur, une redirection ou un autre type de contenu sont refusés."""
        for response in (
            web.Response(status=404, text="non", content_type="text/html"),
            web.Response(status=302, headers={"Location": "http://exemple.invalid/"}),
            web.Response(text="{}", content_type="application/json"),
        ):
            with self.subTest(status=response.status):

                async def handler(request, response=response):
                    return response

                with self.assertRaises(ValueError):
                    await fetch_wiki_page(await self.serve(handler))


if __name__ == "__main__":
    unittest.main()
