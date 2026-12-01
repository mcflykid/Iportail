"""Préparation et vérification des écritures sur la bibliothèque privée."""

from dataclasses import dataclass
import re
import secrets
import time

from anycubic_cloud_api.const.api_endpoints import API_ENDPOINT
from fichiers_cloud import CatalogueCloud, nom_sur, parametres_page
from pilotage import DEPLACER_FICHIER_CLOUD, DOSSIERS_CLOUD, FICHIERS_DOSSIER_CLOUD, RENOMMER_FICHIER_CLOUD

ACTIONS = {
    "renommer": (RENOMMER_FICHIER_CLOUD, {"nom"}),
    "deplacer": (DEPLACER_FICHIER_CLOUD, {"destination"}),
    "supprimer": (API_ENDPOINT.delete_cloud_file, set()),
}
TAILLE_LOT = 4


def reference_admise(valeur):
    return isinstance(valeur, str) and re.fullmatch(r"[a-f0-9]{32}", valeur)


def nouveau_nom(valeur, extension):
    racine = nom_sur(valeur, 200)
    if not racine or not racine.isprintable():
        raise ValueError("Nom invalide")
    while extension and racine.lower().endswith(extension.lower()):
        racine = racine[:-len(extension)].rstrip()
    if not nom_sur(racine, 200) or len(racine + extension) > 256:
        raise ValueError("Nom invalide")
    return racine


@dataclass(frozen=True)
class CibleFichier:
    reference: str
    fichier: tuple
    extension: str
    corps: dict


@dataclass(frozen=True)
class OperationFichier:
    action: str
    endpoint: object
    compte: tuple
    page: tuple
    cibles: tuple[CibleFichier, ...]
    destination: tuple | None
    expire: float

    async def verifier(self, lire):
        catalogue = CatalogueCloud(self.compte[1].catalogue.cle)
        dossier, page, _ = self.page
        if self.destination:
            ref, identifiant, chemin = self.destination
            catalogue.dossiers(await lire(DOSSIERS_CLOUD, query={"parent_folder_id": "0", "all": "true"}))
            if catalogue.dossier_interne(ref) != identifiant or catalogue.chemins.get(ref) != chemin:
                return False
        lignes = await lire(FICHIERS_DOSSIER_CLOUD, corps=parametres_page(dossier, page))
        catalogue.fichiers(lignes, dossier)
        return all(catalogue.fichier_interne(cible.reference) == cible.fichier
                   and catalogue.extensions.get(cible.reference) == cible.extension for cible in self.cibles)


class GestionFichiers:
    def __init__(self):
        self.tickets = {}

    def preparer(self, session, compte, choix):
        action = choix.get("action")
        groupe = "references" in choix
        champ = "references" if groupe else "reference"
        references = choix.get(champ) if groupe else [choix.get(champ)]
        if (not compte or not isinstance(action, str) or action not in ACTIONS
                or set(choix) != {"action", champ} | ACTIONS[action][1]
                or not isinstance(references, list) or not (2 if groupe else 1) <= len(references) <= TAILLE_LOT
                or not all(reference_admise(ref) for ref in references) or len(set(references)) != len(references)
                or (groupe and action == "renommer")
                or not isinstance(session, str) or not re.fullmatch(r"[a-f0-9]{64}", session)):
            raise ValueError("Sélection invalide")
        bibliotheque = compte[1]
        catalogue = bibliotheque.catalogue
        fichiers = [catalogue.fichier_interne(ref) for ref in references]
        page = bibliotheque.derniere_page
        maintenant = time.monotonic()
        if not page or maintenant - page[2] > 120 or any(not f or f[2] != page[0] for f in fichiers):
            raise ValueError("Catalogue ancien")
        noms = [f[3] for f in fichiers]
        plan = {"action": action, **({"fichiers": noms} if groupe else {"fichier": noms[0]})}
        destination = None
        if action == "deplacer":
            ref = choix["destination"]
            if not reference_admise(ref):
                raise ValueError("Destination invalide")
            cible = catalogue.dossier_interne(ref)
            chemin = catalogue.chemins.get(ref)
            if not cible or cible == page[0] or not chemin:
                raise ValueError("Destination invalide")
            destination = (ref, cible, chemin)
            plan["destination"] = chemin
        cibles = []
        for reference, fichier in zip(references, fichiers):
            identifiant, _, _, nom = fichier
            extension = catalogue.extensions.get(reference, "")
            if action == "renommer":
                racine = nouveau_nom(choix["nom"], extension)
                plan["nouveau_nom"] = racine + extension
                if plan["nouveau_nom"] == nom:
                    raise ValueError("Nom inchangé")
                corps = {"id": identifiant, "name": racine}
            elif destination:
                corps = {"target_folder_id": destination[1], "file_ids": [identifiant], "folder_ids": []}
            else:
                corps = {"idArr": [identifiant]}
            cibles.append(CibleFichier(reference, fichier, extension, corps))
        self.tickets = {cle: ticket for cle, ticket in self.tickets.items()
                        if ticket[0] != session and ticket[1] > maintenant}
        if len(self.tickets) >= 64:
            raise ValueError("Confirmations en attente")
        jeton = secrets.token_hex(16)
        operation = OperationFichier(action, ACTIONS[action][0], compte, page, tuple(cibles), destination,
                                     maintenant + 60)
        self.tickets[jeton] = (session, operation.expire, operation)
        return {"jeton": jeton, **plan}

    def confirmer(self, session, compte, jeton, saisie):
        ticket = self.tickets.get(jeton) if reference_admise(jeton) else None
        if not ticket or ticket[0] != session:
            raise ValueError("Confirmation invalide")
        _, expire, operation = self.tickets.pop(jeton)
        attendu = "SUPPRIMER" if operation.action == "supprimer" else None
        if (expire <= time.monotonic() or operation.compte is not compte or saisie != attendu
                or compte[1].derniere_page != operation.page):
            raise ValueError("Confirmation invalide")
        return operation
