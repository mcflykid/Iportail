# SPDX-License-Identifier: GPL-3.0-or-later
"""Dépôt d’un fichier G-code sur le compte Cloud, sans ordre d’impression."""
from contextlib import contextmanager
import hashlib
import os
import re
import secrets

import aiohttp
from yarl import URL

from anycubic.http_transport import ResolveurPublic
from anycubic_cloud_api.const.api_endpoints import API_ENDPOINT
from apercu_impression import HOTE_APERCU
from atelier.dossiers import ouvrir_dossier_prive, verifier_ecriture
from consultation_fichiers import origine_stockage
from fichiers_cloud import entier, nom_sur

MAX_OCTETS = 100 * 1024 * 1024
MAX_LIGNE = 16 * 1024
COMMANDE = re.compile(r"(?:N\d+\s*)?[GMT]\d+(?=[A-Z0-9\s;.*+-]|$)", re.ASCII)


def nom_gcode(valeur):
    nom = nom_sur(valeur, 180)
    if nom and len(nom) > len(".gcode") and nom.lower().endswith(".gcode") and nom.isprintable():
        return nom
    return None


class Gcode:
    def __init__(self):
        self.reste = b""
        self.commande = False
        self.premiere = True

    def _ligne(self, brut):
        if len(brut) > MAX_LIGNE:
            raise ValueError("Ligne trop longue")
        ligne = brut.decode("utf-8-sig" if self.premiere else "utf-8")
        self.premiere = False
        if any(not c.isprintable() and c not in "\t\r" for c in ligne):
            raise ValueError("Contenu binaire")
        ligne = ligne.strip()
        if not ligne or ligne.startswith(";") or (ligne.startswith("(") and ligne.endswith(")")):
            return
        if not COMMANDE.match(ligne):
            raise ValueError("Ligne G-code invalide")
        self.commande = True

    def ajouter(self, bloc):
        *lignes, self.reste = (self.reste + bloc).split(b"\n")
        if len(self.reste) > MAX_LIGNE:
            raise ValueError("Ligne trop longue")
        for ligne in lignes:
            self._ligne(ligne)

    def terminer(self):
        self._ligne(self.reste)
        if not self.commande:
            raise ValueError("Aucune commande G-code")


@contextmanager
def fichier_prive(chemin):
    verifier_ecriture()
    with ouvrir_dossier_prive(chemin) as dossier:
        nom = ".envoi-" + secrets.token_hex(16)
        fd = os.open(nom, os.O_CREAT | os.O_EXCL | os.O_NOFOLLOW | os.O_RDWR, 0o600, dir_fd=dossier)
        with os.fdopen(fd, "w+b") as fichier:
            os.unlink(nom, dir_fd=dossier)
            yield fichier


async def recevoir(blocs, fichier, annonce):
    validation = Gcode()
    empreinte = hashlib.sha256()
    taille = 0
    async for bloc in blocs:
        verifier_ecriture()
        taille += len(bloc)
        if taille > annonce:
            raise ValueError("Taille dépassée")
        validation.ajouter(bloc)
        empreinte.update(bloc)
        fichier.write(bloc)
    if taille != annonce:
        raise ValueError("Fichier incomplet")
    validation.terminer()
    fichier.seek(0)
    return empreinte.digest()


async def envoyer_octets(url, fichier, taille):
    if not origine_stockage(url):
        raise ValueError("Destination de stockage refusée")
    resolveur = ResolveurPublic(aiohttp.ThreadedResolver(), HOTE_APERCU)
    try:
        connecteur = aiohttp.TCPConnector(resolver=resolveur, use_dns_cache=False)
        async with aiohttp.ClientSession(connector=connecteur, trust_env=False, auto_decompress=False,
                                         timeout=aiohttp.ClientTimeout(total=70, sock_read=15)) as session:
            # La version épinglée d’aiohttp rejoue sinon certains PUT déconnectés.
            session._retry_connection = False
            # Un FilePayload de aiohttp ferme sa source. Utiliser un descripteur indépendant.
            with os.fdopen(os.dup(fichier.fileno()), "rb") as source:
                async with session.put(URL(url, encoded=True), data=source, allow_redirects=False, headers={
                    "Content-Length": str(taille), "Content-Type": "application/octet-stream",
                }) as reponse:
                    if reponse.status not in (200, 201, 204):
                        raise ValueError("Stockage indisponible")
    finally:
        await resolveur.close()


async def deposer(nom, taille, fichier, appeler, transferer=envoyer_octets):
    etat, liberee, reservation, identifiant = "refuse", None, None, None
    try:
        espace = await appeler(API_ENDPOINT.user_store, {})
        disponible = entier(espace.get("available_bytes"), 2**53 - 1) if isinstance(espace, dict) else None
        if disponible is None or disponible < taille:
            return {"etat": "quota_indisponible", "reservation_liberee": None}
        etat = "incertain"
        reserve = await appeler(API_ENDPOINT.lock_storage_space, {"name": nom, "size": taille, "is_temp_file": 0})
        if isinstance(reserve, dict):
            reservation = entier(reserve.get("id"), 2**53 - 1)
            url = reserve.get("preSignUrl")
            if reservation and origine_stockage(url):
                await transferer(url, fichier, taille)
                indice = await appeler(API_ENDPOINT.new_file_upload, {"user_lock_space_id": reservation})
                identifiant = entier(indice.get("id"), 2**53 - 1) if isinstance(indice, dict) else None
                if identifiant:
                    etat = "indexe"
            elif reservation:
                etat = "refuse"
    except Exception:
        pass
    finally:
        if reservation:
            try:
                await appeler(API_ENDPOINT.unlock_storage_space, {"id": reservation, "is_delete_cos": 0})
                liberee = True
            except Exception:
                liberee = False
    resultat = {"etat": etat, "reservation_liberee": liberee}
    if identifiant:
        resultat["id_interne"] = identifiant
    return resultat
