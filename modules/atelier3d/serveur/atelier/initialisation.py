# SPDX-License-Identifier: GPL-3.0-or-later
"""Initialisation exclusive du mot de passe web sur une installation vierge."""
import os
from pathlib import Path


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
