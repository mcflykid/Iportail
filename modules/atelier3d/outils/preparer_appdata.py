#!/usr/bin/env python3
"""Prépare hors ligne l’accès web initial d’une appdata locale Atelier 3D."""

import getpass
import os
from pathlib import Path
import sys


def preparer(racine, mot_de_passe):
    """Crée l’arborescence et le secret web seulement s’ils manquent déjà."""
    if not isinstance(mot_de_passe, str) or len(mot_de_passe.strip()) < 6:
        raise ValueError("Le mot de passe web doit contenir au moins six caractères.")

    racine = Path(racine)
    prive = racine / "private"
    etat = racine / "state"
    secret = prive / "web-password"

    # Le secret est validé avant toute écriture. L’ouverture exclusive empêche d’écraser
    # une configuration existante, même si deux préparations démarrent simultanément.
    ancien_umask = os.umask(0o077)
    try:
        etat.mkdir(mode=0o700, parents=True, exist_ok=True)
        prive.mkdir(mode=0o700, parents=True, exist_ok=True)
        try:
            fd = os.open(secret, os.O_WRONLY | os.O_CREAT | os.O_EXCL, 0o600)
        except FileExistsError:
            return "existant"
        try:
            with os.fdopen(fd, "w", encoding="utf-8") as fichier:
                fichier.write(mot_de_passe.strip() + "\n")
                fichier.flush()
                os.fsync(fichier.fileno())
        except BaseException:
            secret.unlink(missing_ok=True)
            raise
    finally:
        os.umask(ancien_umask)
    return "cree"


def main():
    """Prépare le chemin demandé sans lire le réseau ni afficher le secret."""
    if len(sys.argv) != 2:
        raise SystemExit("Usage : python3 modules/atelier3d/outils/preparer_appdata.py <dossier-atelier3d>")
    premier = getpass.getpass("Nouveau mot de passe web Atelier (6 caractères minimum) : ")
    confirmation = getpass.getpass("Confirmez le mot de passe web Atelier : ")
    if premier != confirmation:
        raise SystemExit("Les deux saisies diffèrent ; aucun fichier n’a été écrit.")
    try:
        resultat = preparer(sys.argv[1], premier)
    except ValueError as erreur:
        raise SystemExit(str(erreur)) from None
    if resultat == "cree":
        print("Appdata initialisée. Le mot de passe est conservé dans private/web-password.")
    else:
        print("Un mot de passe existe déjà ; aucun fichier privé n’a été remplacé.")


if __name__ == "__main__":
    main()
