#!/usr/bin/env python3
# SPDX-License-Identifier: GPL-3.0-or-later
"""Récupération des éléments du client amont figé vers un dossier privé hors Git."""

import argparse
import ast
from base64 import b64encode
from contextlib import ExitStack
from hashlib import sha256
from http.client import HTTPException
import json
import os
from pathlib import Path
from secrets import token_hex
from stat import S_ISREG
from urllib.parse import urlsplit
import urllib.request

COMMIT = "2051298aebb73bdc059e96dac638dc9424cfc8b1"
PROFIL = "const/const.py"
CERTIFICATS = (
    "anycubic_mqqt_tls_ca.crt",
    "anycubic_mqqt_tls_client.crt",
    "anycubic_mqqt_tls_client.key",
)
SOURCE_ACTIVE = "ljschmitt"
SOURCES = {
    "ljschmitt": {
        "url": f"https://raw.githubusercontent.com/ljschmitt/hass-anycubic_cloud_v3/{COMMIT}/custom_components/anycubic_ha_integration/anycubic_cloud_api/",
        "empreintes": {
            PROFIL: "5af6d70e6ad995d57b51e9c76d7a72e98ee01c548a4635c360eed709f5f32611",
            "resources/anycubic_mqqt_tls_ca.crt": "7c4b54601bf3158a83f130b2a108b3678c31ff3c267e9355f1d91c5b8701397c",
            "resources/anycubic_mqqt_tls_client.crt": "60a98ff25aae0e7552d9c80e29f63ecb68f7681c9a443d524d23140be8d1a432",
            "resources/anycubic_mqqt_tls_client.key": "7b0e81dcd0b731f18ca8bf180ac2453bf303697787fad08bc4627c021715ba97",
        },
    },
}
TAILLE_MAX = 64 * 1024
DELAI = 8


class SansRedirection(urllib.request.HTTPRedirectHandler):
    def redirect_request(self, *args, **kwargs):
        return None


OUVRIR_AMONT = urllib.request.build_opener(urllib.request.ProxyHandler({}), SansRedirection()).open


def telecharger(nom):
    source = SOURCES[SOURCE_ACTIVE]
    url = source["url"] + nom
    if urlsplit(url).scheme != "https":
        raise RuntimeError("La source du matériel constructeur doit utiliser HTTPS.")
    empreinte = source["empreintes"][nom]
    with OUVRIR_AMONT(url, timeout=DELAI) as reponse:
        contenu = reponse.read(TAILLE_MAX + 1)
    if len(contenu) > TAILLE_MAX or sha256(contenu).hexdigest() != empreinte:
        raise RuntimeError("Intégrité du matériel constructeur non vérifiée.")
    return contenu


def profil_http():
    source = telecharger(PROFIL)
    for node in ast.parse(source).body:
        if isinstance(node, ast.Assign) and any(
            isinstance(t, ast.Name) and t.id == "AC_KNOWN_SEC" for t in node.targets
        ):
            valeur = ast.literal_eval(node.value)
            if isinstance(valeur, str) and valeur:
                return json.dumps({"app_secret": valeur}).encode()
    raise RuntimeError("Le format du client amont a changé.")


def lot_coffre(mqtt_seul=False):
    def emballer(contenu):
        return {"base64": b64encode(contenu).decode("ascii"), "sha256": sha256(contenu).hexdigest()}

    profil = None if mqtt_seul else emballer(profil_http())
    mqtt = {cle: emballer(telecharger("resources/" + nom))
            for cle, nom in zip(("ca", "certificat", "cle"), CERTIFICATS)}
    return {"v": 1, "installeeLe": None, "profil": profil, "mqtt": mqtt}


def verifier_hors_git(dossier):
    dossier = dossier.resolve()
    if any((parent / ".git").exists() for parent in (dossier, *dossier.parents)):
        raise RuntimeError("Indiquez un volume privé hors d’une copie Git.")


DRAPEAUX_DOSSIER = os.O_RDONLY | os.O_DIRECTORY | os.O_NOFOLLOW


def ouvrir_dossier(parent, nom, fermeture):
    try:
        os.mkdir(nom, mode=0o700, dir_fd=parent)
    except FileExistsError:
        pass
    dossier = os.open(nom, DRAPEAUX_DOSSIER, dir_fd=parent)
    fermeture.callback(os.close, dossier)
    os.fchmod(dossier, 0o700)
    return dossier


def fichier_existant(dossier, nom):
    try:
        mode = os.stat(nom, dir_fd=dossier, follow_symlinks=False).st_mode
    except FileNotFoundError:
        return False
    if not S_ISREG(mode):
        raise OSError("Un fichier régulier est attendu dans le volume privé.")
    return True


def effacer(dossier, nom):
    try:
        os.unlink(nom, dir_fd=dossier)
    except FileNotFoundError:
        pass


def publier_fichiers(fichiers):
    # Les descripteurs de dossier ancrent les écritures même si un chemin est remplacé entre deux opérations.
    with ExitStack() as nettoyage:
        temporaires = []
        for dossier, nom, contenu in fichiers:
            existe = fichier_existant(dossier, nom)
            temp = ".atelier3d-" + token_hex(16)
            fd = os.open(temp, os.O_WRONLY | os.O_CREAT | os.O_EXCL, 0o600, dir_fd=dossier)
            nettoyage.callback(effacer, dossier, temp)
            with os.fdopen(fd, "wb") as fichier:
                fichier.write(contenu)
            precedent = None
            if existe:
                precedent = temp + ".precedent"
                os.link(nom, precedent, src_dir_fd=dossier, dst_dir_fd=dossier, follow_symlinks=False)
                nettoyage.callback(effacer, dossier, precedent)
            temporaires.append((dossier, nom, temp, precedent))
        remplaces = []
        try:
            for dossier, nom, temp, precedent in temporaires:
                os.replace(temp, nom, src_dir_fd=dossier, dst_dir_fd=dossier)
                remplaces.append((dossier, nom, precedent))
        except OSError:
            for dossier, nom, precedent in reversed(remplaces):
                if precedent:
                    os.replace(precedent, nom, src_dir_fd=dossier, dst_dir_fd=dossier)
                else:
                    effacer(dossier, nom)
            raise


def prepare(volume, *, http_seul=False, conserver_profil=False):
    """Vérifie tout le lot puis le publie sous private/vendor dans le volume prévu."""
    volume = Path(volume).absolute()
    cible = volume / "private/vendor"
    verifier_hors_git(cible)
    client = "client.json"
    profil = None if conserver_profil and (cible / client).is_file() else profil_http()
    certificats = {} if http_seul else {
        nom: telecharger("resources/" + nom) for nom in CERTIFICATS
    }

    with ExitStack() as fermeture:
        # Le parent du volume est configuré par l’administrateur. Aucun lien n’est suivi sous ce parent.
        racine = os.open(volume.parent, os.O_RDONLY | os.O_DIRECTORY)
        fermeture.callback(os.close, racine)
        atelier = ouvrir_dossier(racine, volume.name, fermeture)
        prive = ouvrir_dossier(atelier, "private", fermeture)
        vendor = ouvrir_dossier(prive, "vendor", fermeture)
        existe = fichier_existant(vendor, client)
        if conserver_profil and not existe and profil is None:
            raise OSError("Le profil client a changé pendant la préparation.")
        fichiers = [(vendor, client, profil)] if profil is not None and not (conserver_profil and existe) else []
        if certificats:
            mqtt = ouvrir_dossier(vendor, "mqtt", fermeture)
            fichiers.extend((mqtt, nom, contenu) for nom, contenu in certificats.items())
        publier_fichiers(fichiers)


if __name__ == "__main__":
    analyseur = argparse.ArgumentParser(description=__doc__)
    analyseur.add_argument("volume", nargs="?", type=Path, help="Dossier de données Atelier 3D hors Git")
    analyseur.add_argument("--http-seul", action="store_true", help="Installer seulement le profil HTTP")
    analyseur.add_argument("--conserver-profil", action="store_true", help="Garder le profil HTTP déjà présent")
    analyseur.add_argument("--vers-coffre", action="store_true", help=argparse.SUPPRESS)
    analyseur.add_argument("--mqtt-seul", action="store_true", help=argparse.SUPPRESS)
    args = analyseur.parse_args()
    os.umask(0o077)
    try:
        if args.vers_coffre and args.volume is None and not (args.http_seul or args.conserver_profil):
            with os.fdopen(3, "wb") as sortie:
                # Le descripteur est réservé au parent. Ne jamais utiliser un fichier ni un terminal.
                from stat import S_ISFIFO, S_ISSOCK
                mode = os.fstat(sortie.fileno()).st_mode
                if not (S_ISFIFO(mode) or S_ISSOCK(mode)):
                    raise OSError("Canal privé indisponible")
                sortie.write(json.dumps(lot_coffre(args.mqtt_seul)).encode("ascii"))
            raise SystemExit(0)
        if args.volume is None or args.vers_coffre or args.mqtt_seul:
            analyseur.error("Indiquez le volume de préparation.")
        prepare(args.volume, http_seul=args.http_seul, conserver_profil=args.conserver_profil)
    except (OSError, HTTPException, RuntimeError, ValueError, SyntaxError):
        raise SystemExit("Préparation du matériel constructeur indisponible.") from None
    print("Matériel client préparé localement. Aucune valeur affichée.")
