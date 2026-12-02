# SPDX-License-Identifier: GPL-3.0-or-later
"""Préférence locale de l’imprimante suivie pour le compte courant."""
import hashlib
import os
from contextlib import suppress
from functools import partial

from atelier.dossiers import lire_fichier_prive, ouvrir_dossier_prive, remplacer_fichier_prive
from releves import chiffre

FICHIER = "imprimante-suivie"


def empreinte(compte, machine):
    return hashlib.sha256(f"atelier3d:selection:{compte}:{machine}".encode()).digest()


def oublier(dossier):
    try:
        os.unlink(FICHIER, dir_fd=dossier)
    except FileNotFoundError:
        return
    os.fsync(dossier)


def suspendre(chemin):
    """Retire le choix du disque et garde en mémoire de quoi le rétablir."""
    with suppress(FileNotFoundError), ouvrir_dossier_prive(chemin) as dossier:
        choix = lire_fichier_prive(dossier, FICHIER, hashlib.sha256().digest_size)
        if choix is not None:
            oublier(dossier)
            return partial(ecrire, chemin, choix)


def ecrire(chemin, choix):
    with ouvrir_dossier_prive(chemin) as dossier:
        remplacer_fichier_prive(dossier, FICHIER, choix)


def enregistrer(chemin, compte, machine):
    ecrire(chemin, empreinte(compte, machine))


def restaurer(chemin, compte, catalogue, ambigues):
    with ouvrir_dossier_prive(chemin) as dossier:
        choix = lire_fichier_prive(dossier, FICHIER, hashlib.sha256().digest_size)
        if choix is None:
            return None
        for ref, entree in catalogue.items():
            if choix == empreinte(compte, chiffre(entree["id"])):
                return ref
        if any(choix == empreinte(compte, machine) for machine in ambigues):
            return None
        # Le catalogue autorisé a répondu. Un choix absent ou d’un autre compte est caduc.
        oublier(dossier)
        return None
