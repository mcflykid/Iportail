"""Index privé des métadonnées effectivement reçues. Aucune URL de stockage n’est publiée."""
import hashlib
import secrets
from datetime import datetime, timezone

from fichiers_imprimante import segment_admis
from fichiers_cloud import entier


def date_clip(valeur):
    try:
        if type(valeur) is int and 946684800 <= valeur <= 4102444800:
            instant = datetime.fromtimestamp(valeur, timezone.utc)
        elif isinstance(valeur, str) and len(valeur) <= 32:
            instant = datetime.fromisoformat(valeur)
        else:
            return None
        return instant.isoformat(timespec="seconds")
    except (ValueError, OverflowError):
        return None


class CatalogueVideos:
    def __init__(self):
        self.cle = secrets.token_bytes(32)
        self.lignes = None
        self.partiel = True

    def observer(self, rapport):
        if (rapport.get("type"), rapport.get("action"), rapport.get("state")) != ("file", "listVideo", "done"):
            return
        donnees = rapport.get("data")
        lignes = donnees.get("records") if isinstance(donnees, dict) else None
        self.lignes = None
        if not isinstance(lignes, list) or len(lignes) > 500:
            return
        elements = {}
        for ligne in lignes:
            nom = ligne.get("filename") if isinstance(ligne, dict) else None
            if not segment_admis(nom) or not nom.casefold().endswith((".mp4", ".mov")):
                continue
            reference = hashlib.blake2s(nom.encode(), key=self.cle, digest_size=16).hexdigest()
            elements[reference] = {"reference": reference, "nom": nom, "date": date_clip(ligne.get("createTime")),
                                   "octets": entier(ligne.get("size"), 2**53 - 1),
                                   "duree_s": entier(ligne.get("duration"), 86400)}
        if not lignes or elements:
            self.lignes = list(elements.values())
            self.partiel = (type(donnees.get("total")) is not int or donnees["total"] != len(self.lignes))

    def page(self, page, recherche):
        if self.lignes is None:
            return {"etat": "indisponible"}
        lignes = [e for e in self.lignes if recherche.casefold() in e["nom"].casefold()]
        debut = (page - 1) * 20
        return {"etat": "disponible", "elements": lignes[debut:debut + 20],
                "suite": debut + 20 < len(lignes), "partiel": self.partiel}
