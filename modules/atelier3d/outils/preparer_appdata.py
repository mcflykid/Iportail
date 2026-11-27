#!/usr/bin/env python3
"""Prépare hors ligne l’accès web initial d’une appdata locale Atelier 3D."""

import getpass
from pathlib import Path
import sys

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "serveur"))
from atelier.initialisation import preparer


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
