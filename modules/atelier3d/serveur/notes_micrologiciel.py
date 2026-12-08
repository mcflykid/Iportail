"""Notes de version du micrologiciel, en lecture seule : celles du Cloud d'abord, puis une page publique du wiki.

Rien ici n'installe ni n'écrit vers la machine. Les seules requêtes sortantes sont des GET vers une liste fixe
d'hôtes, en HTTPS, avec TLS vérifié, résolution publique contrôlée, taille et délai bornés. Le HTML reçu est
réduit à des lignes de texte ; aucune balise ne quitte ce module et aucune erreur ne transporte de détail.
"""

import asyncio
import re
import ssl
import time
from datetime import datetime, timezone
from html.parser import HTMLParser
from urllib.parse import urljoin, urlsplit

import aiohttp
from yarl import URL

from anycubic.http_transport import ResolveurPublic

# Hôtes admis pour toute requête sortante de ce module. Aucune valeur reçue du Cloud ne choisit une adresse.
HOTES_AUTORISES = frozenset({"wiki.anycubic.com"})
# Une page « journal des versions » par modèle, adresses figées dans le code.
PAGE_KOBRA_S1 = "https://wiki.anycubic.com/en/fdm-3d-printer/kobra-s1-combo/firmware-update-guide"
PAGES_WIKI = {"kobra s1": PAGE_KOBRA_S1, "kobra s1 combo": PAGE_KOBRA_S1}

TAILLE_PAGE_MAX = 256 * 1024
DELAI_S = 6
REDIRECTIONS_MAX = 2
TTL_PAGE_S = 6 * 3600
TTL_ECHEC_S = 15 * 60
TTL_RESULTAT_S = 5 * 60
ENTREES_MAX = 8
VERSIONS_MAX = 80
LIGNES_MAX = 60
LIGNE_MAX = 400
DESCRIPTION_CLOUD_MAX = 16_000

_VERSION = re.compile(r"^[Vv]?(\d{1,4}(?:\.\d{1,4}){1,4})$")
_DATE_PAGE = re.compile(r'updated-at="([^"]{1,40})"')
_BLOCS = {"p", "li", "br", "div", "tr", "h1", "h2", "h3", "h4", "h5", "h6", "ul", "ol", "table"}
_TITRES = {"h1", "h2", "h3", "h4"}
_IGNORES = {"script", "style", "noscript", "svg", "iframe"}


class ErreurNotes(Exception):
    """Échec de lecture ; seul un code fixe est conservé, jamais l'adresse, la réponse ni la cause."""

    def __init__(self, code):
        self.code = code
        super().__init__(code)


def version_propre(valeur):
    """Renvoie « 2.7.2.7 » pour « V2.7.2.7 », ou None si le texte n'a pas la forme d'une version."""
    correspondance = _VERSION.match(valeur.strip()) if isinstance(valeur, str) else None
    return correspondance.group(1) if correspondance else None


def cle_modele(modele):
    return modele.strip().casefold().removeprefix("anycubic ") if isinstance(modele, str) else ""


def url_admise(url):
    """Vrai pour une adresse HTTPS sans identifiants, sur un hôte de la liste fixe et le port 443."""
    if not isinstance(url, str) or not re.fullmatch(r"[\x21-\x7e]{1,2048}", url) or "\\" in url:
        return False
    try:
        morceaux = urlsplit(url)
        port = morceaux.port
    except ValueError:
        return False
    return (morceaux.scheme == "https" and morceaux.hostname in HOTES_AUTORISES
            and morceaux.netloc == morceaux.hostname and port in (None, 443)
            and not morceaux.fragment and ".." not in morceaux.path.split("/"))


def _borner(texte):
    return " ".join(texte.replace("¶", " ").split())[:LIGNE_MAX]


class _Texte(HTMLParser):
    """Réduit du HTML à des lignes de texte : balises, scripts et styles disparaissent."""

    def __init__(self):
        super().__init__(convert_charrefs=True)
        self.lignes = []
        self.courante = []
        self.ignore = 0

    def _clore(self):
        texte = _borner("".join(self.courante))
        self.courante = []
        if texte and len(self.lignes) < LIGNES_MAX:
            self.lignes.append(texte)

    def handle_starttag(self, tag, attrs):
        if tag in _IGNORES:
            self.ignore += 1
        elif tag in _BLOCS:
            self._clore()

    def handle_endtag(self, tag):
        if tag in _IGNORES:
            self.ignore = max(0, self.ignore - 1)
        elif tag in _BLOCS:
            self._clore()

    def handle_data(self, data):
        if not self.ignore:
            self.courante.append(data)


def lignes_depuis_html(html):
    """Texte brut d'un fragment HTML, une ligne par bloc, borné en nombre et en longueur."""
    analyseur = _Texte()
    analyseur.feed(html if isinstance(html, str) else "")
    analyseur.close()
    analyseur._clore()
    return analyseur.lignes


class _JournalWiki(HTMLParser):
    """Lit un journal des versions : un titre « Vx.y.z » suivi de paragraphes jusqu'au titre suivant."""

    def __init__(self):
        super().__init__(convert_charrefs=True)
        self.versions = {}
        self.titre = None
        self.version = None
        self.ligne = None
        self.ignore = 0

    def handle_starttag(self, tag, attrs):
        if tag in _IGNORES:
            self.ignore += 1
        elif tag in _TITRES:
            self.titre = []
            self.version = None
        elif tag in ("p", "li") and self.version:
            self.ligne = []

    def handle_endtag(self, tag):
        if tag in _IGNORES:
            self.ignore = max(0, self.ignore - 1)
        elif tag in _TITRES and self.titre is not None:
            version = version_propre(_borner("".join(self.titre)))
            self.titre = None
            self.version = version
            if version and len(self.versions) < VERSIONS_MAX:
                self.versions.setdefault(version, [])
            elif version:
                self.version = None
        elif tag in ("p", "li") and self.ligne is not None:
            texte = _borner("".join(self.ligne))
            self.ligne = None
            lignes = self.versions[self.version]
            if texte and len(lignes) < LIGNES_MAX:
                lignes.append(texte)

    def handle_data(self, data):
        if self.ignore:
            return
        if self.titre is not None:
            self.titre.append(data)
        elif self.ligne is not None:
            self.ligne.append(data)


def date_iso(valeur):
    """Date ISO 8601 UTC d'un instant en secondes ou en millisecondes, ou None s'il est invraisemblable."""
    if type(valeur) is not int:
        return None
    secondes = valeur // 1000 if valeur >= 100_000_000_000 else valeur
    if not 946_684_800 <= secondes <= 4_102_444_800:
        return None
    return datetime.fromtimestamp(secondes, timezone.utc).strftime("%Y-%m-%d")


def analyser_page_wiki(html):
    """Renvoie ({version: [lignes]}, date de mise à jour de la page ou None). Aucun HTML n'en ressort."""
    if not isinstance(html, str):
        return {}, None
    analyseur = _JournalWiki()
    analyseur.feed(html)
    analyseur.close()
    correspondance = _DATE_PAGE.search(html)
    date = None
    if correspondance:
        try:
            date = datetime.fromisoformat(correspondance.group(1).replace("Z", "+00:00")).strftime("%Y-%m-%d")
        except ValueError:
            date = None
    return {v: lignes for v, lignes in analyseur.versions.items() if lignes}, date


def notes_cloud(firmware):
    """Notes fournies par le Cloud dans l'objet de version de la machine : lignes, date et caractère obligatoire."""
    if not isinstance(firmware, dict):
        return {"lignes": [], "publie": None, "obligatoire": False}
    description = firmware.get("update_desc")
    lignes = lignes_depuis_html(description[:DESCRIPTION_CLOUD_MAX]) if isinstance(description, str) else []
    return {"lignes": lignes, "publie": date_iso(firmware.get("update_date")),
            "obligatoire": str(firmware.get("force_update", "")).lower() in ("1", "true")}


class _SessionPublique:
    """Session aiohttp dont la résolution DNS est vérifiée pour un seul hôte, avec TLS vérifié."""

    def __init__(self, hote):
        self.resolveur = ResolveurPublic(aiohttp.ThreadedResolver(), hote)
        connecteur = aiohttp.TCPConnector(resolver=self.resolveur, use_dns_cache=False,
                                          ssl=ssl.create_default_context(), limit=1)
        self.session = aiohttp.ClientSession(connector=connecteur, trust_env=False, auto_decompress=False,
                                             timeout=aiohttp.ClientTimeout(total=DELAI_S))

    async def __aenter__(self):
        return self.session

    async def __aexit__(self, *_):
        await self.session.close()
        await self.resolveur.close()


def session_publique(hote):
    return _SessionPublique(hote)


async def _lire_corps(reponse):
    annonce = reponse.headers.get("Content-Length", "")
    if annonce.isdecimal() and int(annonce) > TAILLE_PAGE_MAX:
        raise ErreurNotes("trop_grand")
    contenu = bytearray()
    async for bloc in reponse.content.iter_chunked(16 * 1024):
        contenu.extend(bloc)
        if len(contenu) > TAILLE_PAGE_MAX:
            raise ErreurNotes("trop_grand")
    return contenu.decode("utf-8", errors="replace")


async def telecharger_page(url, *, fabrique=session_publique, delai=DELAI_S):
    """GET d'une page HTML publique. Chaque redirection est revalidée contre la liste fixe, sinon refusée."""
    try:
        async with asyncio.timeout(delai):
            for _ in range(REDIRECTIONS_MAX + 1):
                if not url_admise(url):
                    raise ErreurNotes("hote_refuse")
                async with fabrique(urlsplit(url).hostname) as session:
                    async with session.get(URL(url, encoded=True), allow_redirects=False,
                                           headers={"Accept-Encoding": "identity", "Accept": "text/html"}) as reponse:
                        if 300 <= reponse.status < 400:
                            cible = reponse.headers.get("Location")
                            if not isinstance(cible, str) or len(cible) > 2048:
                                raise ErreurNotes("redirection_refusee")
                            url = urljoin(url, cible)
                            continue
                        if reponse.status != 200 or "html" not in (reponse.content_type or ""):
                            raise ErreurNotes("reponse_inattendue")
                        return await _lire_corps(reponse)
            raise ErreurNotes("redirection_refusee")
    except ErreurNotes:
        raise
    except (TimeoutError, asyncio.TimeoutError):
        raise ErreurNotes("delai") from None
    except (aiohttp.ClientError, OSError, ValueError):
        raise ErreurNotes("reseau") from None


class NotesMicrologiciel:
    """Assemble les notes d'une machine ; les pages du wiki et les résultats sont gardés avec une expiration."""

    def __init__(self, lire_page=telecharger_page, horloge=time.monotonic):
        self.lire_page = lire_page
        self.horloge = horloge
        self.pages = {}
        self.resultats = {}
        self.verrou = asyncio.Lock()

    async def journal_wiki(self, url):
        """Journal analysé d'une page, ou None si elle est indisponible (échec gardé 15 minutes, sans réessai)."""
        maintenant = self.horloge()
        gardee = self.pages.get(url)
        if gardee and gardee[0] > maintenant:
            return gardee[1]
        async with self.verrou:
            maintenant = self.horloge()
            gardee = self.pages.get(url)
            if gardee and gardee[0] > maintenant:
                return gardee[1]
            try:
                journal = analyser_page_wiki(await self.lire_page(url))
                duree = TTL_PAGE_S
            except ErreurNotes:
                journal, duree = None, TTL_ECHEC_S
            if len(self.pages) >= ENTREES_MAX:
                self.pages.pop(next(iter(self.pages)))
            self.pages[url] = (maintenant + duree, journal)
            return journal

    async def lire(self, cle, modele, lire_firmware):
        """Résultat prêt à projeter. `lire_firmware` n'est appelé que si le résultat gardé a expiré."""
        gardee = self.resultats.get(cle)
        if gardee and gardee[0] > self.horloge():
            return gardee[1]
        firmware = await lire_firmware()
        resultat = await self.assembler(modele, firmware)
        if len(self.resultats) >= ENTREES_MAX:
            self.resultats.pop(next(iter(self.resultats)))
        self.resultats[cle] = (self.horloge() + TTL_RESULTAT_S, resultat)
        return resultat

    async def assembler(self, modele, firmware):
        firmware = firmware if isinstance(firmware, dict) else {}
        actuelle = version_propre(firmware.get("firmware_version"))
        proposee = version_propre(firmware.get("available_version"))
        if proposee == actuelle:
            proposee = None
        cloud = notes_cloud(firmware)
        url = PAGES_WIKI.get(cle_modele(modele))
        besoins = [(role, version) for role, version in (("disponible", proposee), ("actuelle", actuelle)) if version]
        notes = []
        journal = None
        if url and any(role == "actuelle" or not cloud["lignes"] for role, _ in besoins):
            journal = await self.journal_wiki(url)
        for role, version in besoins:
            if role == "disponible" and cloud["lignes"]:
                notes.append({"role": role, "version": version, "source": "cloud", "publie": cloud["publie"],
                              "lignes": cloud["lignes"]})
            elif journal and journal[0].get(version):
                notes.append({"role": role, "version": version, "source": "wiki", "publie": journal[1],
                              "lignes": journal[0][version]})
        return {"etat": "disponible", "version_actuelle": actuelle, "version_disponible": proposee,
                "obligatoire": cloud["obligatoire"] and proposee is not None, "notes": notes,
                "wiki_indisponible": bool(url and besoins and journal is None)}
