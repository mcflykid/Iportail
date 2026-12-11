"""Projection privée du catalogue Cloud. Aucun accès réseau."""

import hashlib
import re
import time
import unicodedata
from collections import defaultdict, deque
from datetime import datetime, timezone
from apercu_impression import url_apercu
from consultation_fichiers import LIMITE_OCTETS
from pilotage import DOSSIERS_CLOUD, FICHIERS_DOSSIER_CLOUD
from anycubic_cloud_api.const.api_endpoints import API_ENDPOINT

TAILLE_PAGE = 20
PAGES_FILTRE_MAX = 20
DOSSIERS_MAX = 1000
PROFONDEUR_MAX = 20


def entier(valeur, maximum):
    if isinstance(valeur, str) and re.fullmatch(r"[0-9]{1,14}", valeur):
        valeur = int(valeur)
    return valeur if type(valeur) is int and 0 <= valeur <= maximum else None


def nom_sur(valeur, maximum):
    if not isinstance(valeur, str) or not 1 <= len(valeur) <= maximum:
        return None
    if re.search(r"[/\\\x00-\x1f\x7f\u202a-\u202e\u2066-\u2069]", valeur):
        return None
    extrait = valeur.strip()
    return extrait if extrait not in ("", ".", "..") else None


def quota(brut):
    if not isinstance(brut, dict):
        return None
    total = entier(brut.get("total_bytes"), 2**53 - 1)
    utilise = entier(brut.get("used_bytes"), 2**53 - 1)
    if total is None or utilise is None or utilise > total:
        return None
    return {"total": total, "utilise": utilise}



def fichiers_trier(fichiers, recherche, tri):
    """Filtre puis trie la vue d’un dossier, en reléguant les valeurs inconnues."""
    if tri not in ("nom", "taille", "date", "duree") or not isinstance(recherche, str) or len(recherche) > 100:
        raise ValueError("Critère de fichiers invalide")

    def plier(texte):
        return "".join(caractere for caractere in unicodedata.normalize("NFD", texte.casefold())
                       if unicodedata.category(caractere) != "Mn")

    terme = plier(recherche.strip())
    resultat = [fichier for fichier in fichiers if terme in plier(fichier["nom"])]
    if tri == "nom":
        cle = lambda f: (f.get("nom", "").casefold(), f.get("reference", ""))
    else:
        champ = {"taille": "octets", "date": "ajoute_le", "duree": "duree_estimee"}[tri]
        cle = lambda f: (f.get(champ) is None, f.get(champ) if f.get(champ) is not None else 0,
                         f.get("nom", "").casefold())
    return sorted(resultat, key=cle)

def parametres_page(dossier, page):
    return {"page": page, "limit": TAILLE_PAGE, "file_type": 0, "orderby": 1, "machine_type": 0,
            "folder_id": dossier, "filename": "", "file_extension_type": 0}


def extension_fichier(nom, annonce):
    if (isinstance(annonce, str) and re.fullmatch(r"\.?[A-Za-z0-9]+(?:\.[A-Za-z0-9]+){0,3}", annonce)
            and len(annonce) <= 32):
        suffixe = "." + annonce.lstrip(".")
        if nom.lower().endswith(suffixe.lower()) and len(nom) > len(suffixe):
            return nom[-len(suffixe):]
    if nom.lower().endswith(".gcode.3mf") and len(nom) > len(".gcode.3mf"):
        return nom[-len(".gcode.3mf"):]
    base, point, extension = nom.rpartition(".")
    return point + extension if base else ""


class CatalogueCloud:
    def __init__(self, cle):
        self.cle = cle
        self.refs_dossiers = {"racine": 0}
        self.chemins = {"racine": "Racine"}
        self.refs_fichiers = {}
        self.extensions = {}
        self.medias = {}

    def reference(self, domaine, identifiant):
        return hashlib.blake2s(f"{domaine}:{identifiant}".encode(), key=self.cle, digest_size=16).hexdigest()

    def dossier_interne(self, reference):
        return self.refs_dossiers.get(reference)

    def fichier_interne(self, reference):
        return self.refs_fichiers.get(reference)

    def media_interne(self, reference):
        return self.medias.get(reference)

    def dossiers(self, lignes):
        self.refs_dossiers = {"racine": 0}
        self.chemins = {"racine": "Racine"}
        self.refs_fichiers = {}
        self.extensions = {}
        self.medias = {}
        if not isinstance(lignes, list) or len(lignes) > DOSSIERS_MAX:
            raise ValueError("Arborescence Cloud invalide")
        enfants = defaultdict(list)
        for ligne in lignes:
            if not isinstance(ligne, dict):
                continue
            id_dossier = entier(ligne.get("id"), 2**31 - 1)
            parent = entier(ligne.get("parent_folder_id"), 2**31 - 1)
            nom = nom_sur(ligne.get("name"), 100)
            if id_dossier and parent is not None and nom:
                enfants[parent].append((id_dossier, nom))
        vue = []
        visites = {0}
        file = deque([(0, "racine", 0)])
        while file:
            parent, ref_parent, profondeur = file.popleft()
            if profondeur >= PROFONDEUR_MAX:
                continue
            for id_dossier, nom in enfants[parent]:
                if id_dossier in visites:
                    continue
                visites.add(id_dossier)
                ref = self.reference("dossier", id_dossier)
                self.refs_dossiers[ref] = id_dossier
                self.chemins[ref] = self.chemins[ref_parent] + " › " + nom
                vue.append({"reference": ref, "parent": ref_parent, "nom": nom})
                file.append((id_dossier, ref, profondeur + 1))
        return vue

    def vider_fichiers(self):
        self.refs_fichiers = {}
        self.extensions = {}
        self.medias = {}

    def fichiers(self, lignes, dossier, conserver=False):
        if not conserver:
            self.vider_fichiers()
        if not isinstance(lignes, list) or len(lignes) > TAILLE_PAGE:
            raise ValueError("Page Cloud invalide")
        fichiers = []
        for ligne in lignes:
            if (not isinstance(ligne, dict) or type(ligne.get("is_folder")) not in (int, bool)
                    or ligne["is_folder"] != 0):
                continue
            if entier(ligne.get("folder_id"), 2**31 - 1) != dossier:
                continue
            identifiant = entier(ligne.get("id"), 2**53 - 1)
            nom = nom_sur(ligne.get("old_filename"), 256)
            if not identifiant or not nom:
                continue
            ref = self.reference("fichier", identifiant)
            if ref in self.refs_fichiers:
                continue
            gcode = entier(ligne.get("gcode_id"), 2**53 - 1) or None
            self.refs_fichiers[ref] = (identifiant, gcode, dossier, nom)
            self.extensions[ref] = extension_fichier(nom, ligne.get("file_extension"))
            image = url_apercu({"img": ligne.get("thumbnail")}) or url_apercu(ligne)
            octets = entier(ligne.get("size"), 2**53 - 1)
            self.medias[ref] = (image, octets)
            date = entier(ligne.get("time"), 253_402_300_799)
            estimee = entier(ligne.get("estimated_time_s"), 31_536_000)
            fichiers.append({"reference": ref, "nom": nom, "octets": octets, "apercu": image is not None or gcode is not None,
                             "telechargeable": octets is None or 0 < octets <= LIMITE_OCTETS,
                             "ajoute_le": datetime.fromtimestamp(date, timezone.utc).isoformat() if date else None,
                             "duree_estimee": estimee / 60 if estimee is not None else None,
                             "gcode_associe": gcode is not None})
        return {"fichiers": fichiers, "suite": len(lignes) == TAILLE_PAGE}


class BibliothequeCloud:
    def __init__(self, cle):
        self.catalogue = CatalogueCloud(cle)
        self.arborescence = None
        self.espace = None
        self.derniere_page = None
        self.pages_fichiers = {}

    async def lire(self, reference, page, appeler, recherche="", tri=None):
        maintenant = time.monotonic()
        if self.arborescence is None or self.arborescence[0] <= maintenant:
            brut = await appeler(DOSSIERS_CLOUD, query={"parent_folder_id": "0", "all": "true"})
            self.arborescence = maintenant + 60, self.catalogue.dossiers(brut)

        dossier = self.catalogue.dossier_interne(reference)
        if dossier is None:
            return {"etat": "dossier_indisponible", "dossiers": self.arborescence[1]}

        couverture = True
        if tri is None:
            donnees = await appeler(FICHIERS_DOSSIER_CLOUD, corps=parametres_page(dossier, page))
            fichiers = self.catalogue.fichiers(donnees, dossier)
        else:
            cache = self.pages_fichiers.get(dossier)
            if cache is None or cache[0] <= maintenant:
                donnees = []
                couverture = False
                for numero in range(1, PAGES_FILTRE_MAX + 1):
                    bloc = await appeler(FICHIERS_DOSSIER_CLOUD, corps=parametres_page(dossier, numero))
                    if not isinstance(bloc, list) or len(bloc) > TAILLE_PAGE:
                        raise ValueError("Page Cloud invalide")
                    donnees.extend(bloc)
                    if len(bloc) < TAILLE_PAGE:
                        couverture = True
                        break
                cache = (maintenant + 60, donnees, couverture)
                if len(self.pages_fichiers) >= 8:
                    self.pages_fichiers.pop(next(iter(self.pages_fichiers)))
                self.pages_fichiers[dossier] = cache
            donnees, couverture = cache[1], cache[2]
            self.catalogue.vider_fichiers()
            fichiers = []
            for debut_pages in range(0, len(donnees), TAILLE_PAGE):
                bloc = donnees[debut_pages:debut_pages + TAILLE_PAGE]
                fichiers.extend(self.catalogue.fichiers(bloc, dossier, conserver=True)["fichiers"])
            resultat = fichiers_trier(fichiers, recherche, tri)
            debut = (page - 1) * TAILLE_PAGE
            fichiers = {"fichiers": resultat[debut:debut + TAILLE_PAGE], "suite": debut + TAILLE_PAGE < len(resultat)}
        self.derniere_page = (dossier, page, time.monotonic())
        if self.espace is None or self.espace[0] <= maintenant:
            try:
                espace = quota(await appeler(API_ENDPOINT.user_store, corps={}))
            except Exception:
                espace = None
            self.espace = maintenant + 60, espace
        return {"etat": "disponible", "dossiers": self.arborescence[1], "quota": self.espace[1], **fichiers,
                **({"couverture_partielle": not couverture} if tri is not None else {})}
