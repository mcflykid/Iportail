"""Données du module dans l’appdata du portail ; /appdata reste le chemin historique par défaut."""
import os
import stat
from contextlib import contextmanager
from pathlib import Path


def donnees(relatif):
    return Path(os.environ.get("ATELIER3D_DONNEES", "/appdata")) / relatif


@contextmanager
def ouvrir_dossier_prive(chemin):
    drapeaux = os.O_RDONLY | os.O_DIRECTORY | os.O_NOFOLLOW
    parent = os.open(chemin.parent, drapeaux)
    try:
        fd = os.open(chemin.name, drapeaux, dir_fd=parent)
        try:
            info = os.fstat(fd)
            if info.st_uid != os.geteuid() or stat.S_IMODE(info.st_mode) != 0o700:
                raise PermissionError("Répertoire privé invalide")
            yield fd
        finally:
            os.close(fd)
    finally:
        os.close(parent)


def lire_fichier_prive(dossier, nom, octets_max):
    try:
        fd = os.open(nom, os.O_RDONLY | os.O_NOFOLLOW | os.O_NONBLOCK, dir_fd=dossier)
    except FileNotFoundError:
        return None
    with os.fdopen(fd, "rb") as fichier:
        info = os.fstat(fichier.fileno())
        if (not stat.S_ISREG(info.st_mode) or info.st_uid != os.geteuid()
                or info.st_nlink != 1 or stat.S_IMODE(info.st_mode) != 0o600):
            raise PermissionError("Fichier privé invalide")
        contenu = fichier.read(octets_max + 1)
    if len(contenu) > octets_max:
        raise ValueError("Fichier privé trop grand")
    return contenu


def remplacer_fichier_prive(dossier, nom, contenu):
    provisoire = "." + nom + ".tmp"
    try:
        os.unlink(provisoire, dir_fd=dossier)
    except FileNotFoundError:
        pass
    fd = os.open(provisoire, os.O_WRONLY | os.O_CREAT | os.O_EXCL | os.O_NOFOLLOW, 0o600, dir_fd=dossier)
    try:
        with os.fdopen(fd, "wb") as fichier:
            fichier.write(contenu)
            fichier.flush()
            os.fsync(fichier.fileno())
        os.replace(provisoire, nom, src_dir_fd=dossier, dst_dir_fd=dossier)
        os.fsync(dossier)
    finally:
        try:
            os.unlink(provisoire, dir_fd=dossier)
        except FileNotFoundError:
            pass
