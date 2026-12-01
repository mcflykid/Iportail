"""Journal local borné des ordres et de leurs accusés de réception."""

import json
import os
import re
import stat
from contextlib import contextmanager
from pathlib import Path
from threading import Lock


_FICHIER = "commandes.json"
_PROVISOIRE = ".commandes.json.tmp"
_OCTETS_MAX = 65_536
_ACTIONS = {"pause", "reprise", "arreter", "lancer", "secher", "arreter-sechage", "charger", "decharger"}
_RESULTATS = {"en_cours", "acceptee", "rejetee", "incertaine"}
_IDENTIFIANT = re.compile(r"[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}")


def _valider(entree):
    if (type(entree) is not dict or set(entree) != {"id", "action", "date", "resultat"}
            or type(entree["id"]) is not str or not _IDENTIFIANT.fullmatch(entree["id"])
            or type(entree["action"]) is not str or entree["action"] not in _ACTIONS
            or type(entree["date"]) is not int or not 0 <= entree["date"] <= 9_999_999_999_999
            or type(entree["resultat"]) is not str or entree["resultat"] not in _RESULTATS):
        raise ValueError("Événement de commande invalide")


class JournalCommandes:
    def __init__(self, dossier, *, limite=100):
        if not 1 <= limite <= 100:
            raise ValueError("Capacité du journal invalide")
        self.dossier = Path(dossier)
        self.limite = limite
        self.verrou = Lock()
        self.actifs = set()

    @contextmanager
    def _ouvrir(self):
        drapeaux = os.O_RDONLY | os.O_DIRECTORY | os.O_NOFOLLOW
        parent = os.open(self.dossier.parent, drapeaux)
        try:
            fd = os.open(self.dossier.name, drapeaux, dir_fd=parent)
            try:
                info = os.fstat(fd)
                if info.st_uid != os.geteuid() or stat.S_IMODE(info.st_mode) != 0o700:
                    raise PermissionError("Répertoire de commandes invalide")
                yield fd
            finally:
                os.close(fd)
        finally:
            os.close(parent)

    def _lire(self, dossier):
        try:
            fd = os.open(_FICHIER, os.O_RDONLY | os.O_NOFOLLOW | os.O_NONBLOCK, dir_fd=dossier)
        except FileNotFoundError:
            return []
        with os.fdopen(fd, "rb") as fichier:
            info = os.fstat(fichier.fileno())
            if (not stat.S_ISREG(info.st_mode) or info.st_uid != os.geteuid()
                    or info.st_nlink != 1 or stat.S_IMODE(info.st_mode) != 0o600):
                raise PermissionError("Fichier de commandes invalide")
            donnees = fichier.read(_OCTETS_MAX + 1)
        if len(donnees) > _OCTETS_MAX:
            raise ValueError("Journal trop grand")
        lignes = json.loads(donnees)
        if type(lignes) is not list or len(lignes) > 100:
            raise ValueError("Journal invalide")
        for ligne in lignes:
            _valider(ligne)
        if len({ligne["id"] for ligne in lignes}) != len(lignes):
            raise ValueError("Événements de commande en double")
        return lignes

    def _ecrire(self, dossier, lignes):
        try:
            os.unlink(_PROVISOIRE, dir_fd=dossier)
        except FileNotFoundError:
            pass
        fd = os.open(_PROVISOIRE, os.O_WRONLY | os.O_CREAT | os.O_EXCL | os.O_NOFOLLOW,
                     0o600, dir_fd=dossier)
        try:
            with os.fdopen(fd, "wb") as fichier:
                fichier.write(json.dumps(lignes, separators=(",", ":")).encode())
                fichier.flush()
                os.fsync(fichier.fileno())
            os.replace(_PROVISOIRE, _FICHIER, src_dir_fd=dossier, dst_dir_fd=dossier)
            os.fsync(dossier)
        finally:
            try:
                os.unlink(_PROVISOIRE, dir_fd=dossier)
            except FileNotFoundError:
                pass

    def lire(self):
        with self.verrou, self._ouvrir() as dossier:
            return [
                {"action": ligne["action"], "date": ligne["date"],
                 "resultat": "incertaine" if (ligne["resultat"] == "en_cours"
                                               and ligne["id"] not in self.actifs)
                 else ligne["resultat"]}
                for ligne in reversed(self._lire(dossier)[-self.limite:])
            ]

    def noter(self, entree):
        _valider(entree)
        with self.verrou, self._ouvrir() as dossier:
            lignes = self._lire(dossier)
            identifiant = entree["id"]
            index = next((i for i, ligne in enumerate(lignes) if ligne["id"] == identifiant), None)
            if entree["resultat"] == "en_cours" and index is None:
                lignes.append(entree)
            elif (index is not None and entree["resultat"] != "en_cours"
                  and lignes[index] == {**entree, "resultat": "en_cours"}):
                lignes[index] = entree
            else:
                raise ValueError("Transition de commande invalide")
            self._ecrire(dossier, lignes[-self.limite:])
            if entree["resultat"] == "en_cours":
                self.actifs.add(identifiant)
                self.actifs.intersection_update(ligne["id"] for ligne in lignes[-self.limite:])
            else:
                self.actifs.discard(identifiant)
