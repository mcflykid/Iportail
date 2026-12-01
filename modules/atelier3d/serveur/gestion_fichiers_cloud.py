"""Préparation et vérification des écritures unitaires de la bibliothèque privée."""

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
class OperationFichier:
    action: str
    endpoint: object
    corps: dict
    compte: tuple
    page: tuple
    reference: str
    fichier: tuple
    extension: str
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
        return (catalogue.fichier_interne(self.reference) == self.fichier
                and catalogue.extensions.get(self.reference) == self.extension)


class GestionFichiers:
    def __init__(self):
        self.tickets = {}

    def preparer(self, session, compte, choix):
        action = choix.get("action")
        reference = choix.get("reference")
        if (not compte or not isinstance(action, str) or action not in ACTIONS or not reference_admise(reference)
                or set(choix) != {"action", "reference"} | ACTIONS[action][1]
                or not isinstance(session, str) or not re.fullmatch(r"[a-f0-9]{64}", session)):
            raise ValueError("Sélection invalide")
        bibliotheque = compte[1]
        catalogue = bibliotheque.catalogue
        fichier = catalogue.fichier_interne(reference)
        page = bibliotheque.derniere_page
        maintenant = time.monotonic()
        if not fichier or not page or maintenant - page[2] > 120 or fichier[2] != page[0]:
            raise ValueError("Catalogue ancien")
        identifiant, _, dossier, nom = fichier
        extension = catalogue.extensions.get(reference, "")
        plan = {"action": action, "fichier": nom}
        destination = None
        if action == "renommer":
            racine = nouveau_nom(choix["nom"], extension)
            plan["nouveau_nom"] = racine + extension
            if plan["nouveau_nom"] == nom:
                raise ValueError("Nom inchangé")
            corps = {"id": identifiant, "name": racine}
        elif action == "deplacer":
            ref = choix["destination"]
            if not reference_admise(ref):
                raise ValueError("Destination invalide")
            cible = catalogue.dossier_interne(ref)
            chemin = catalogue.chemins.get(ref)
            if not cible or cible == dossier or not chemin:
                raise ValueError("Destination invalide")
            destination = (ref, cible, chemin)
            plan["destination"] = chemin
            corps = {"target_folder_id": cible, "file_ids": [identifiant], "folder_ids": []}
        else:
            corps = {"idArr": [identifiant]}
        self.tickets = {cle: ticket for cle, ticket in self.tickets.items()
                        if ticket[0] != session and ticket[1] > maintenant}
        if len(self.tickets) >= 64:
            raise ValueError("Confirmations en attente")
        jeton = secrets.token_hex(16)
        operation = OperationFichier(action, ACTIONS[action][0], corps, compte, page, reference, fichier,
                                     extension, destination, maintenant + 60)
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
