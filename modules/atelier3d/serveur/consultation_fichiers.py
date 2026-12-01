# SPDX-License-Identifier: GPL-3.0-or-later
"""Téléchargement en flux depuis l’origine documentée, sans identifiant de compte."""
from contextlib import asynccontextmanager
import re
from urllib.parse import unquote, urlsplit

import aiohttp
from yarl import URL

from anycubic.http_transport import ResolveurPublic
from apercu_impression import HOTE_APERCU
from pilotage import TELECHARGEMENTS_CLOUD, identifiant

LIMITE_OCTETS = 128 * 1024 * 1024


def origine_stockage(url):
    if not isinstance(url, str) or not re.fullmatch(r"[\x21-\x7e]{1,4096}", url) or "\\" in url or "#" in url:
        return False
    try:
        morceaux = urlsplit(url)
        chemin = unquote(morceaux.path)
    except ValueError:
        return False
    return (morceaux.scheme == "https" and morceaux.netloc == HOTE_APERCU and chemin.startswith("/")
            and len(chemin) > 1 and not re.search(r"[\\\x00-\x1f\x7f]", chemin)
            and not {".", ".."}.intersection(chemin.split("/")))


async def url_telechargement(lire, fichier):
    if not identifiant(fichier):
        return None
    liens = await lire(TELECHARGEMENTS_CLOUD, corps={"ids": [fichier]})
    if not isinstance(liens, list) or len(liens) != 1:
        return None
    lien = liens[0]
    if isinstance(lien, dict):
        if "id" in lien and (type(lien["id"]) not in (int, str) or lien["id"] not in (fichier, str(fichier))):
            return None
        lien = lien.get("url")
    return lien if origine_stockage(lien) else None


def taille_telechargement(statut, longueur, compression, annonce):
    if (statut == 200 and type(longueur) is int and 0 < longueur <= LIMITE_OCTETS
            and compression in (None, "identity") and (annonce is None or longueur == annonce)):
        return longueur
    return None


@asynccontextmanager
async def ouvrir_telechargement(url, annonce):
    if not origine_stockage(url):
        raise ValueError("Origine de fichier refusée")
    resolveur = ResolveurPublic(aiohttp.ThreadedResolver(), HOTE_APERCU)
    try:
        connecteur = aiohttp.TCPConnector(resolver=resolveur, use_dns_cache=False)
        async with aiohttp.ClientSession(connector=connecteur, trust_env=False, auto_decompress=False,
                                         timeout=aiohttp.ClientTimeout(total=70, sock_read=15)) as client:
            async with client.get(URL(url, encoded=True), allow_redirects=False,
                                  headers={"Accept-Encoding": "identity"}) as reponse:
                taille = taille_telechargement(reponse.status, reponse.content_length,
                                               reponse.headers.get("Content-Encoding"), annonce)
                if taille is None:
                    raise ValueError("Téléchargement refusé")
                yield reponse.content.iter_chunked(64 * 1024), taille
    finally:
        await resolveur.close()
