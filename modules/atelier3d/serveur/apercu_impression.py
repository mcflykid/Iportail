"""Aperçus PNG servis depuis l’origine de stockage documentée."""

import json
import re
from urllib.parse import urlsplit

import aiohttp
from yarl import URL

from anycubic.http_transport import ResolveurPublic
from anycubic_cloud_api.const.const import PROJECT_IMAGE_URL_BASE

HOTE_APERCU = urlsplit(PROJECT_IMAGE_URL_BASE).hostname
TAILLE_PNG_MAX = 512 * 1024
_PNG = b"\x89PNG\r\n\x1a\n"


def url_apercu(projet):
    for champ in ("img", "image_url", "thumbnail", "thumbnail_url"):
        url = projet.get(champ)
        if _url_admise(url):
            return url
    tranche = projet.get("slice_param")
    if isinstance(tranche, str) and len(tranche) <= 64 * 1024:
        try:
            tranche = json.loads(tranche)
        except (ValueError, RecursionError):
            tranche = None
    for cle in (projet.get("image_id"), tranche.get("image_id") if isinstance(tranche, dict) else None):
        if isinstance(cle, str) and re.fullmatch(r"[a-zA-Z0-9._/-]{1,512}", cle) and not cle.startswith("/"):
            url = PROJECT_IMAGE_URL_BASE + cle
            if _url_admise(url):
                return url
    return None


def _url_admise(url):
    if not isinstance(url, str) or not re.fullmatch(r"[\x21-\x7e]{1,4096}", url) or "\\" in url:
        return False
    try:
        morceaux = urlsplit(url)
    except ValueError:
        return False
    return (morceaux.scheme == "https" and morceaux.netloc == HOTE_APERCU and not morceaux.fragment
            and morceaux.path.lower().endswith(".png") and ".." not in morceaux.path.split("/"))


async def lire_png(reponse):
    if reponse.status != 200 or reponse.content_type != "image/png":
        return None
    contenu = bytearray()
    async for bloc in reponse.content.iter_chunked(16 * 1024):
        contenu.extend(bloc)
        if len(contenu) > TAILLE_PNG_MAX:
            return None
    if len(contenu) < 33 or not contenu.startswith(_PNG + b"\0\0\0\x0dIHDR"):
        return None
    taille = [int.from_bytes(contenu[i:i + 4], "big") for i in (16, 20)]
    return bytes(contenu) if all(1 <= dim <= 1024 for dim in taille) else None


async def telecharger_apercu(url):
    if not _url_admise(url):
        return None
    resolveur = ResolveurPublic(aiohttp.ThreadedResolver(), HOTE_APERCU)
    try:
        connecteur = aiohttp.TCPConnector(resolver=resolveur, use_dns_cache=False)
        async with aiohttp.ClientSession(connector=connecteur, trust_env=False, auto_decompress=False,
                                         timeout=aiohttp.ClientTimeout(total=7)) as client:
            async with client.get(URL(url, encoded=True), allow_redirects=False, headers={"Accept-Encoding": "identity"}) as reponse:
                return await lire_png(reponse)
    except (aiohttp.ClientError, TimeoutError, ValueError):
        return None
    finally:
        await resolveur.close()
