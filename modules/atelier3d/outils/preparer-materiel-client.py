#!/usr/bin/env python3
# SPDX-License-Identifier: GPL-3.0-or-later
"""Récupération des éléments du client amont figé vers un dossier privé hors Git."""

import argparse
import ast
from contextlib import ExitStack
from hashlib import sha256
from http.client import HTTPException
import json
import os
from pathlib import Path
import tempfile
import urllib.request

COMMIT = "2051298aebb73bdc059e96dac638dc9424cfc8b1"
BASE = f"https://raw.githubusercontent.com/ljschmitt/hass-anycubic_cloud_v3/{COMMIT}/custom_components/anycubic_ha_integration/anycubic_cloud_api/"
PROFIL = "const/const.py"
EMPREINTES = {
    PROFIL: "5af6d70e6ad995d57b51e9c76d7a72e98ee01c548a4635c360eed709f5f32611",
    "resources/anycubic_mqqt_tls_ca.crt": "7c4b54601bf3158a83f130b2a108b3678c31ff3c267e9355f1d91c5b8701397c",
    "resources/anycubic_mqqt_tls_client.crt": "60a98ff25aae0e7552d9c80e29f63ecb68f7681c9a443d524d23140be8d1a432",
    "resources/anycubic_mqqt_tls_client.key": "7b0e81dcd0b731f18ca8bf180ac2453bf303697787fad08bc4627c021715ba97",
}
TAILLE_MAX = 64 * 1024


def telecharger(nom):
    with urllib.request.urlopen(BASE + nom, timeout=8) as reponse:
        contenu = reponse.read(TAILLE_MAX + 1)
    if len(contenu) > TAILLE_MAX or sha256(contenu).hexdigest() != EMPREINTES[nom]:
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


def verifier_hors_git(dossier):
    dossier = dossier.resolve()
    if any((parent / ".git").exists() for parent in (dossier, *dossier.parents)):
        raise RuntimeError("Indiquez un volume privé hors d’une copie Git.")


def prepare(output, *, http_seul=False, conserver_profil=False, client_file=None, mqtt_dir=None):
    """Vérifie tout le lot, puis remplace chaque fichier de façon atomique."""
    out = Path(output)
    client = Path(client_file) if client_file else out / "client.json"
    mqtt = Path(mqtt_dir) if mqtt_dir else out / "mqtt"
    destinations = {}
    if not conserver_profil or not client.is_file():
        destinations[client] = PROFIL
    if not http_seul:
        destinations.update((mqtt / Path(nom).name, nom) for nom in EMPREINTES if nom != PROFIL)

    for path in destinations:
        verifier_hors_git(path.parent)
        if path.is_dir():
            raise OSError("Un dossier occupe la destination.")
    fichiers = {
        path: profil_http() if nom == PROFIL else telecharger(nom)
        for path, nom in destinations.items()
    }

    # Préparer toutes les écritures avant le premier remplacement. mkstemp impose le mode 0600.
    with ExitStack() as nettoyage:
        temporaires = {}
        sauvegardes = {}
        for path, contenu in fichiers.items():
            path.parent.mkdir(parents=True, exist_ok=True, mode=0o700)
            if path.parent in (out, out / "mqtt"):
                for dossier in (out.parent, out, path.parent):
                    dossier.chmod(0o700)
            fd, nom_temp = tempfile.mkstemp(dir=path.parent)
            temp = Path(nom_temp)
            nettoyage.callback(temp.unlink, missing_ok=True)
            with os.fdopen(fd, "wb") as fichier:
                fichier.write(contenu)
            temporaires[path] = temp
            if path.exists() or path.is_symlink():
                precedent = temp.with_suffix(".precedent")
                os.link(path, precedent, follow_symlinks=False)
                nettoyage.callback(precedent.unlink, missing_ok=True)
                sauvegardes[path] = precedent
        remplaces = []
        try:
            for path, temp in temporaires.items():
                temp.replace(path)
                remplaces.append(path)
        except OSError:
            for path in reversed(remplaces):
                if path in sauvegardes:
                    sauvegardes[path].replace(path)
                else:
                    path.unlink()
            raise


if __name__ == "__main__":
    analyseur = argparse.ArgumentParser(description=__doc__)
    analyseur.add_argument("volume", type=Path, help="Dossier de données Atelier 3D hors Git")
    analyseur.add_argument("--http-seul", action="store_true", help="Installer seulement le profil HTTP")
    analyseur.add_argument("--conserver-profil", action="store_true", help="Garder le profil HTTP déjà présent")
    args = analyseur.parse_args()
    os.umask(0o077)
    try:
        prepare(args.volume.resolve() / "private" / "vendor", http_seul=args.http_seul,
                conserver_profil=args.conserver_profil,
                client_file=os.environ.get("ANYCUBIC_CLIENT_FILE"), mqtt_dir=os.environ.get("ANYCUBIC_MQTT_DIR"))
    except (OSError, HTTPException, RuntimeError, ValueError, SyntaxError):
        raise SystemExit("Préparation du matériel constructeur indisponible.") from None
    print("Matériel client préparé localement. Aucune valeur affichée.")
