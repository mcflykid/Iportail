"""Notes de version du micrologiciel : cloud d'abord, puis wiki officiel Anycubic, puis fichier de secours du dépôt."""

import asyncio
import json
import re
import time
from datetime import UTC, datetime
from html.parser import HTMLParser
from pathlib import Path

import aiohttp

# Pages « journal des versions » du wiki officiel, une par modèle. Adresses fixes : aucune valeur reçue n'y entre.
WIKI_PAGES = {
    "kobra s1": "https://wiki.anycubic.com/en/fdm-3d-printer/kobra-s1-combo/firmware-update-guide",
    "kobra 3 v2": "https://wiki.anycubic.com/en/fdm-3d-printer/kobra-3-v2-combo/firmware-update",
}
FALLBACK_FILE = Path(__file__).with_name("release_notes_officielles.json")
FETCH_TIMEOUT_SECONDS = 5
MAX_PAGE_BYTES = 2_000_000
MAX_TEXT = 4000
RETRY_SECONDS = 24 * 3600
MAX_ENTRIES = 64
VERSION_HEADING = re.compile(r"^[Vv]?(\d+(?:\.\d+){1,4})$")
PAGE_DATE = re.compile(r'updated-at="([^"]+)"')


def clean_version(value):
    """Renvoie la version sans « V » initial ni espaces, ou None si ce n'est pas un texte de version."""
    if not isinstance(value, str):
        return None
    match = VERSION_HEADING.match(value.strip())
    return match.group(1) if match else None


def wiki_key(model):
    """Renvoie la clé de page wiki d'un nom de modèle, ou None quand Anycubic ne publie pas de journal connu."""
    name = model.casefold().removeprefix("anycubic ").strip() if isinstance(model, str) else ""
    return name if name in WIKI_PAGES else None


class WikiLog(HTMLParser):
    """Lit un journal des versions : un titre « Vx.y.z » suivi de paragraphes jusqu'au titre suivant."""

    def __init__(self):
        """Prépare la lecture ; `versions` associe chaque version à ses lignes de texte."""
        super().__init__(convert_charrefs=True)
        self.versions = {}
        self.heading = None
        self.version = None
        self.line = None
        self.suppressed = None

    def handle_starttag(self, tag, attrs):
        """Ouvre un titre ou une ligne de texte ; les scripts et styles sont ignorés."""
        if tag in ("script", "style"):
            self.suppressed = tag
        elif tag in ("h1", "h2", "h3", "h4"):
            self.heading = []
            self.version = None
        elif tag in ("p", "li") and self.version:
            self.line = []

    def handle_endtag(self, tag):
        """Referme un titre (qui donne la version courante) ou une ligne gardée si elle n'est pas vide."""
        if tag == self.suppressed:
            self.suppressed = None
        elif tag in ("h1", "h2", "h3", "h4") and self.heading is not None:
            text = " ".join("".join(self.heading).replace("¶", " ").split())
            self.heading = None
            self.version = clean_version(text)
            if self.version:
                self.versions.setdefault(self.version, [])
        elif tag in ("p", "li") and self.line is not None:
            text = " ".join("".join(self.line).split())
            self.line = None
            if text:
                self.versions[self.version].append(text)

    def handle_data(self, data):
        """Recopie uniquement le texte visible du titre ou de la ligne ouverte."""
        if self.suppressed:
            return
        if self.heading is not None:
            self.heading.append(data)
        elif self.line is not None:
            self.line.append(data)


def to_epoch(value):
    """Convertit une date ISO (avec ou sans heure) en secondes ; None si le texte n'est pas une date."""
    try:
        moment = datetime.fromisoformat(str(value).replace("Z", "+00:00"))
    except ValueError:
        return None
    return int(moment.replace(tzinfo=moment.tzinfo or UTC).timestamp())


def parse_wiki_page(html, version):
    """Renvoie (texte, date de mise à jour de la page) pour une version, ou None si la page ne la décrit pas."""
    parser = WikiLog()
    parser.feed(html[:MAX_PAGE_BYTES])
    parser.close()
    lines = parser.versions.get(clean_version(version) or "")
    if not lines:
        return None
    match = PAGE_DATE.search(html)
    return "\n".join(lines)[:MAX_TEXT], to_epoch(match.group(1)) if match else None


async def fetch_wiki_page(url):
    """Télécharge une page du wiki en lecture seule, sans identifiant ; lève une erreur réseau ou ValueError."""
    timeout = aiohttp.ClientTimeout(total=FETCH_TIMEOUT_SECONDS)
    async with aiohttp.ClientSession(
        timeout=timeout, headers={"User-Agent": "anycubic-cloud-page"}
    ) as session:
        async with session.get(url, allow_redirects=False) as response:
            if response.status != 200 or "html" not in response.content_type:
                raise ValueError("Réponse inattendue du wiki")
            body = await response.content.read(MAX_PAGE_BYTES + 1)
    if len(body) > MAX_PAGE_BYTES:
        raise ValueError("Page du wiki trop volumineuse")
    return body.decode("utf-8", errors="replace")


def empty_note():
    """Renvoie la forme d'une note sans texte : la fenêtre affiche alors sa phrase de repli."""
    return {
        "text": "",
        "published": None,
        "required": False,
        "source": None,
        "source_url": None,
        "source_date": None,
    }


def load_fallback(path=FALLBACK_FILE):
    """Lit le fichier de secours (modèle → version → texte, date, lien) ; un fichier illisible équivaut à aucun secours."""
    try:
        data = json.loads(Path(path).read_text(encoding="utf-8"))
    except (OSError, ValueError):
        return {}
    return data if isinstance(data, dict) else {}


class ReleaseNotes:
    """Mémoire des notes par (modèle, version) : une seule tentative en ligne par version et par 24 h."""

    def __init__(self, fetch=fetch_wiki_page, fallback=None, clock=time.time):
        """`fetch` lit une page du wiki (remplaçable en test) ; `fallback` remplace le fichier du dépôt."""
        self.fetch = fetch
        self.fallback = load_fallback() if fallback is None else fallback
        self.clock = clock
        self.entries = {}
        self.tasks = set()

    def lookup(self, model, version, cloud=None):
        """Renvoie la note à afficher pour une version : texte du cloud, sinon wiki, sinon secours, sinon vide.

        `cloud` est la note déjà lue dans la réponse du cloud (même forme que `firmware_release_notes`).
        Ne bloque jamais : la lecture du wiki part en tâche de fond et sert au prochain appel.
        """
        version = clean_version(version)
        if not version or not isinstance(model, str):
            return empty_note()
        key = (model.casefold(), version)
        entry = self.entries.get(key)
        if entry is None:
            if len(self.entries) >= MAX_ENTRIES:
                self.entries.pop(next(iter(self.entries)))
            entry = self.entries[key] = {"cloud": None, "wiki": None, "tried": None}
        if cloud and cloud.get("text"):
            entry["cloud"] = {
                **empty_note(),
                "text": cloud["text"],
                "published": cloud.get("published"),
                "required": bool(cloud.get("required")),
                "source": "cloud",
            }
        if entry["cloud"]:
            return dict(entry["cloud"])
        if entry["wiki"]:
            return {**entry["wiki"], "required": bool(cloud and cloud.get("required"))}
        self.schedule(key, entry, model, version)
        return self.stored(model, version, cloud)

    def stored(self, model, version, cloud):
        """Renvoie la note de secours du dépôt, ou une note vide qui garde l'indicateur « obligatoire » du cloud."""
        name = model.casefold().removeprefix("anycubic ").strip()
        for label, block in self.fallback.items():
            if (
                not isinstance(block, dict)
                or label.casefold().removeprefix("anycubic ").strip() != name
            ):
                continue
            text = (block.get("versions") or {}).get(version)
            if isinstance(text, str) and text.strip():
                return {
                    **empty_note(),
                    "text": text.strip()[:MAX_TEXT],
                    "required": bool(cloud and cloud.get("required")),
                    "source": "depot",
                    "source_url": block.get("source_url"),
                    "source_date": to_epoch(block.get("source_date")),
                }
        return {**empty_note(), "required": bool(cloud and cloud.get("required"))}

    def schedule(self, key, entry, model, version):
        """Lance la lecture du wiki si aucune tentative récente n'a eu lieu pour cette version."""
        page = wiki_key(model)
        now = self.clock()
        if page is None or (entry["tried"] is not None and now - entry["tried"] < RETRY_SECONDS):
            return
        try:
            loop = asyncio.get_running_loop()
        except RuntimeError:
            return
        entry["tried"] = now
        task = loop.create_task(self.read_wiki(entry, page, version))
        self.tasks.add(task)
        task.add_done_callback(self.tasks.discard)

    async def read_wiki(self, entry, page, version):
        """Garde le texte du wiki pour la version ; toute erreur ou version absente laisse le secours en place."""
        url = WIKI_PAGES[page]
        try:
            html = await self.fetch(url)
            parsed = parse_wiki_page(html, version)
        except (aiohttp.ClientError, asyncio.TimeoutError, ValueError, OSError):
            return
        if parsed:
            text, updated = parsed
            entry["wiki"] = {
                **empty_note(),
                "text": text,
                "source": "wiki",
                "source_url": url,
                "source_date": updated,
            }


NOTES = ReleaseNotes()
