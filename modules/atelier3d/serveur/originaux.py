"""Originaux déposés sur une fiche d’historique, sans transfert Anycubic."""

from contextlib import contextmanager, suppress
from fcntl import LOCK_EX, LOCK_NB, flock
import hashlib
import json
import os
import re
import stat
import struct
from zipfile import BadZipFile, ZipFile

from atelier.dossiers import ouvrir_dossier_prive, verifier_ecriture
from envoi_fichier_cloud import MAX_OCTETS
from fichiers_cloud import nom_sur

MAX_OCTETS_ARCHIVE = 512 * 1024 * 1024
MAX_ORIGINAUX = 2000
MAX_PAR_FICHE = 12
ENTETE = 1024
TEMPORAIRE = ".depot"
REFERENCE = re.compile(r"[a-f0-9]{64}")
NOM_BLOB = re.compile(r"([a-f0-9]{64})-([a-f0-9]{64})")
COMMANDE = re.compile(rb"^[ \t]*(?:N[0-9]+[ \t]*)?[GMT][0-9]+(?=[A-Z0-9\s;.*+-]|$)", re.M | re.I)


class ArchivePleine(ValueError):
    pass


def nom_original(valeur):
    nom = nom_sur(valeur, 180)
    if nom and nom == valeur and nom.isprintable():
        extension = ".gcode.3mf" if nom.lower().endswith(".gcode.3mf") else ".gcode"
        if nom.lower().endswith(extension) and nom[:-len(extension)].strip():
            return nom
    return None


def _nom_blob(cle, reference):
    if not REFERENCE.fullmatch(cle) or not REFERENCE.fullmatch(reference):
        raise ValueError("Original indisponible")
    return f"{cle}-{reference}"


def _ouvrir(dossier, cle, reference):
    fd = os.open(_nom_blob(cle, reference), os.O_RDONLY | os.O_NOFOLLOW | os.O_NONBLOCK, dir_fd=dossier)
    fichier = os.fdopen(fd, "rb")
    try:
        info = os.fstat(fd)
        if not (stat.S_ISREG(info.st_mode) and info.st_uid == os.geteuid() and info.st_nlink == 1
                and stat.S_IMODE(info.st_mode) == 0o600 and ENTETE < info.st_size <= ENTETE + MAX_OCTETS):
            raise PermissionError("Original privé invalide")
        contenu = json.loads(fichier.read(ENTETE))
        if (type(contenu) is not dict or set(contenu) != {"version", "nom"} or contenu["version"] != 1
                or not nom_original(contenu["nom"])):
            raise ValueError("Original privé invalide")
        return {"reference": reference, "nom": contenu["nom"], "octets": info.st_size - ENTETE}, fichier
    except BaseException:
        fichier.close()
        raise


def _verifier_projet(fichier, taille):
    # Le répertoire ZIP est borné avant la lecture de ses seules métadonnées.
    # En-tête de fin, commentaire maximal et éventuel localisateur ZIP64.
    longueur = min(taille, 22 + 65_535 + 20)
    fichier.seek(ENTETE + taille - longueur)
    fin = fichier.read(longueur)
    indice = fin.rfind(b"PK\x05\x06")
    if indice < 0 or len(fin) - indice < 22:
        raise ValueError("Projet 3MF invalide")
    if indice >= 20 and fin[indice - 20:indice - 16] == b"PK\x06\x07":
        raise ValueError("Projet 3MF invalide")
    _, disque, central, entrees, total, taille_index, debut_index, commentaire = struct.unpack_from("<4s4H2LH", fin, indice)
    if (disque or central or entrees != total or not 1 <= total <= 2048 or taille_index > 1024 * 1024
            or debut_index + taille_index != taille - longueur + indice or indice + 22 + commentaire != len(fin)):
        raise ValueError("Projet 3MF invalide")
    try:
        with ZipFile(fichier) as projet:
            noms = projet.infolist()
            if (len(noms) != total or "[Content_Types].xml" not in projet.namelist()
                    or not any(info.filename.lower().endswith(".gcode") and info.file_size > 0
                               and not info.flag_bits & 1 for info in noms)):
                raise ValueError("Projet sans original G-code")
    except (BadZipFile, NotImplementedError) as err:
        raise ValueError("Projet 3MF invalide") from err


class ArchiveOriginaux:
    def __init__(self, prive):
        self.prive = prive

    @contextmanager
    def _dossier(self, *, creer=False, retirer=False):
        with ouvrir_dossier_prive(self.prive) as parent:
            if creer:
                with suppress(FileExistsError):
                    os.mkdir("originaux", mode=0o700, dir_fd=parent)
                    os.fsync(parent)
            fd = os.open("originaux", os.O_RDONLY | os.O_NOFOLLOW | os.O_DIRECTORY, dir_fd=parent)
            try:
                info = os.fstat(fd)
                if info.st_uid != os.geteuid() or stat.S_IMODE(info.st_mode) != 0o700:
                    raise PermissionError("Archive privée invalide")
                if creer or retirer:
                    flock(fd, LOCK_EX | LOCK_NB)
                yield fd
            finally:
                os.close(fd)

    def _relever(self, dossier, cle):
        originaux = []
        nombre = octets = 0
        with os.scandir(dossier) as fichiers:
            for indice, entree in enumerate(fichiers):
                if indice > MAX_ORIGINAUX:
                    raise ArchivePleine("Archive pleine")
                blob = NOM_BLOB.fullmatch(entree.name)
                if not blob:
                    if entree.name == TEMPORAIRE:
                        continue
                    raise PermissionError("Entrée imprévue dans l’archive")
                info = entree.stat(follow_symlinks=False)
                if not (stat.S_ISREG(info.st_mode) and info.st_uid == os.geteuid() and info.st_nlink == 1
                        and stat.S_IMODE(info.st_mode) == 0o600 and ENTETE < info.st_size <= ENTETE + MAX_OCTETS):
                    raise PermissionError("Original privé invalide")
                nombre += 1
                octets += info.st_size - ENTETE
                if blob[1] == cle:
                    meta, fichier = _ouvrir(dossier, cle, blob[2])
                    fichier.close()
                    originaux.append(meta)
        return nombre, octets, sorted(originaux, key=lambda meta: (meta["nom"].casefold(), meta["reference"]))

    def lister(self, cle):
        try:
            with self._dossier() as dossier:
                nombre, octets, originaux = self._relever(dossier, cle)
        except FileNotFoundError:
            nombre, octets, originaux = 0, 0, []
        return {"originaux": originaux, "octets_utilises": octets, "quota_octets": MAX_OCTETS_ARCHIVE,
                "place_disponible": nombre < MAX_ORIGINAUX and len(originaux) < MAX_PAR_FICHE
                and octets < MAX_OCTETS_ARCHIVE}

    def ouvrir(self, cle, reference):
        with self._dossier() as dossier:
            return _ouvrir(dossier, cle, reference)

    def retirer(self, cle, reference):
        with self._dossier(retirer=True) as dossier:
            _, fichier = _ouvrir(dossier, cle, reference)
            fichier.close()
            os.unlink(_nom_blob(cle, reference), dir_fd=dossier)
            os.fsync(dossier)

    async def deposer(self, cle, nom, taille, blocs, admis):
        if not nom_original(nom) or not 1 <= taille <= MAX_OCTETS:
            raise ValueError("Original invalide")
        verifier_ecriture()
        with self._dossier(creer=True) as dossier:
            with suppress(FileNotFoundError):
                os.unlink(TEMPORAIRE, dir_fd=dossier)
            nombre, octets, originaux = self._relever(dossier, cle)
            if nombre >= MAX_ORIGINAUX or len(originaux) >= MAX_PAR_FICHE or octets + taille > MAX_OCTETS_ARCHIVE:
                raise ArchivePleine("Archive pleine")
            fd = os.open(TEMPORAIRE, os.O_CREAT | os.O_EXCL | os.O_NOFOLLOW | os.O_RDWR, 0o600, dir_fd=dossier)
            try:
                with os.fdopen(fd, "w+b") as fichier:
                    return await self._recevoir(dossier, fichier, cle, nom, taille, blocs, admis)
            finally:
                with suppress(FileNotFoundError):
                    os.unlink(TEMPORAIRE, dir_fd=dossier)

    async def _recevoir(self, dossier, fichier, cle, nom, taille, blocs, admis):
        meta = json.dumps({"version": 1, "nom": nom}, ensure_ascii=False).encode("utf-8")
        fichier.write(meta.ljust(ENTETE, b" "))
        recus = 0
        empreinte = hashlib.sha256()
        projet = nom.lower().endswith(".3mf")
        async for bloc in blocs:
            verifier_ecriture()
            recus += len(bloc)
            if recus > taille or (not projet and b"\0" in bloc):
                raise ValueError("Original invalide")
            empreinte.update(bloc)
            fichier.write(bloc)
        if recus != taille:
            raise ValueError("Original incomplet")
        fichier.flush()
        if projet:
            _verifier_projet(fichier, taille)
        else:
            fichier.seek(ENTETE)
            if not COMMANDE.search(fichier.read(min(taille, 1024 * 1024)).removeprefix(b"\xef\xbb\xbf")):
                raise ValueError("Aucune commande G-code")
        if not admis():
            raise FileNotFoundError("Fiche indisponible")
        reference = empreinte.hexdigest()
        try:
            existant, source = _ouvrir(dossier, cle, reference)
        except FileNotFoundError:
            os.fsync(fichier.fileno())
            verifier_ecriture()
            os.replace(TEMPORAIRE, _nom_blob(cle, reference), src_dir_fd=dossier, dst_dir_fd=dossier)
            os.fsync(dossier)
            return {"reference": reference, "nom": nom, "octets": taille}
        source.close()
        return existant
