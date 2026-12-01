"""Transport fermé des ordres et vérification HTTPS avant transmission."""

import ipaddress
import json
import socket

import aiohttp

from anycubic.http_transport import AnycubicRateLimited
from anycubic_cloud_api.const.api_endpoints import API_ENDPOINT
from anycubic_cloud_api.models.http import AnycubicAPIEndpoint, HTTP_METHODS

HOTE = "cloud-universe.anycubic.com"
RACINE = f"https://{HOTE}/p/p/workbench/api"
TAILLE_MAX = 128 * 1024
ORDRES = {"pause": 2, "reprise": 3, "arreter": 4}
PHASES_PILOTABLES = {
    "pause": {"en_cours"},
    "reprise": {"en_pause"},
    "arreter": {"en_cours", "en_pause", "prechauffage", "nivellement"},
}

DOSSIERS_CLOUD = AnycubicAPIEndpoint(HTTP_METHODS.GET, "/v5/cloud-file/folder/list")
FICHIERS_DOSSIER_CLOUD = AnycubicAPIEndpoint(HTTP_METHODS.POST, "/work/index/userFiles")
LECTURES_FICHIERS = {DOSSIERS_CLOUD: "GET", FICHIERS_DOSSIER_CLOUD: "POST", API_ENDPOINT.user_store: "POST"}


class ResolveurCloud(aiohttp.abc.AbstractResolver):
    def __init__(self, resolveur):
        self.resolveur = resolveur

    async def resolve(self, host, port=0, family=socket.AF_UNSPEC):
        if host != HOTE or port != 443:
            raise OSError("Destination Cloud refusée")
        adresses = await self.resolveur.resolve(host, port, family)
        if not adresses:
            raise OSError("Destination Cloud introuvable")
        for adresse in adresses:
            ip = ipaddress.ip_address(adresse["host"])
            if (not ip.is_global or ip.is_multicast or ip.is_reserved
                    or getattr(ip, "ipv4_mapped", None) or getattr(ip, "is_site_local", False)):
                raise OSError("Adresse Cloud refusée")
        return adresses

    async def close(self):
        await self.resolveur.close()


async def _requete_cloud(methode, endpoint, en_tetes, *, query=None, corps=None):
    autorises = {API_ENDPOINT.printer_info: "GET", API_ENDPOINT.send_order: "POST", **LECTURES_FICHIERS}
    if autorises.get(endpoint) != methode:
        raise ValueError("Requête de pilotage hors contrat")
    resolveur = ResolveurCloud(aiohttp.ThreadedResolver())
    try:
        connecteur = aiohttp.TCPConnector(resolver=resolveur, use_dns_cache=False)
        async with aiohttp.ClientSession(connector=connecteur, trust_env=False,
                                         timeout=aiohttp.ClientTimeout(total=10)) as client:
            async with client.request(methode, RACINE + endpoint.endpoint, params=query,
                                      json=corps, headers=en_tetes, allow_redirects=False) as rep:
                if rep.status == 429:
                    raise AnycubicRateLimited.from_header(rep.headers.get("Retry-After"))
                if rep.status != 200:
                    raise ValueError("Réponse Cloud refusée")
                brut = bytearray()
                async for bloc in rep.content.iter_chunked(16 * 1024):
                    brut.extend(bloc)
                    if len(brut) > TAILLE_MAX:
                        raise ValueError("Réponse Cloud trop grande")
                return json.loads(brut)
    finally:
        await resolveur.close()


def identifiant(valeur):
    return type(valeur) is int and 1 <= valeur < 2**53


async def lire_details(en_tetes, imprimante):
    if not identifiant(imprimante):
        raise ValueError("Imprimante invalide")
    return await _requete_cloud("GET", API_ENDPOINT.printer_info, en_tetes, query={"id": str(imprimante)})


async def lire_stockage(en_tetes, endpoint, *, query=None, corps=None):
    methode = LECTURES_FICHIERS.get(endpoint)
    if not methode:
        raise ValueError("Lecture de stockage hors contrat")
    return await _requete_cloud(methode, endpoint, en_tetes, query=query, corps=corps)


async def transmettre_commande(en_tetes, action, imprimante, tache):
    async def transport(corps):
        return await _requete_cloud("POST", API_ENDPOINT.send_order, en_tetes, corps=corps)

    return await envoyer_une_fois(transport, action, imprimante, tache)


async def envoyer_une_fois(transmettre, action, imprimante, tache):
    if not isinstance(action, str) or action not in ORDRES or not identifiant(imprimante) or not identifiant(tache):
        raise ValueError("Ordre ou cible invalide")
    corps = {"order_id": ORDRES[action], "printer_id": imprimante, "project_id": tache,
             "data": None, "ams_info": None, "settings": None}
    try:
        reponse = await transmettre(corps)
    except AnycubicRateLimited:
        raise
    except Exception:
        return "incertaine"
    if not isinstance(reponse, dict):
        return "incertaine"
    code = reponse.get("code")
    donnees = reponse.get("data")
    msg = donnees.get("msgid") if isinstance(donnees, dict) else None
    if type(code) is int and code == 1 and isinstance(msg, str) and 0 < len(msg) <= 128:
        return "acceptee"
    return "incertaine"
