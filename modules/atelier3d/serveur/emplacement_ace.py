"""Profils fermés et prévol d’un emplacement ACE renseigné manuellement."""

from filament_ace import emplacement_admis
from prevol_machine import ace_unique, alimentation_au_repos, verifier_machine_au_repos
from releves import chiffre, couleur_rgb, emplacement_charge, objet, slots

PROFILS = {
    "pla-noir": ("PLA", (0, 0, 0)),
    "pla-blanc": ("PLA", (255, 255, 255)),
    "petg-noir": ("PETG", (0, 0, 0)),
    "petg-blanc": ("PETG", (255, 255, 255)),
}
CHAMPS_BOBINE = ("occupation", "rfid", "matiere", "couleurs")


def profil_admis(choix):
    if (type(choix) is not dict or set(choix) != {"emplacement", "profil"}
            or not emplacement_admis(choix["emplacement"]) or not isinstance(choix["profil"], str)):
        return None
    return PROFILS.get(choix["profil"])


def prevol_emplacement(choix, cible, detail):
    profil = profil_admis(choix)
    if not profil:
        raise ValueError("Profil ACE hors contrat")
    verifier_machine_au_repos(cible, detail)
    boite, nom = ace_unique(detail)
    numero = choix["emplacement"]
    charge = emplacement_charge(boite)
    ligne = (slots(boite, nom) or {}).get(numero, {})
    if (charge is None or charge == numero or not alimentation_au_repos(boite)
            or ligne.get("occupation") != "occupe" or ligne.get("rfid") is not False
            or not ligne.get("matiere") or not ligne.get("couleurs")):
        raise ValueError("Emplacement non modifiable")
    matiere, rgb = profil
    couleurs = [couleur_rgb(list(rgb))]
    contexte = {
        "projet": chiffre(objet(detail.get("project")).get("id")), "modele": chiffre(boite.get("model_id")),
        "charge": charge, "bobine": {champ: ligne.get(champ) for champ in CHAMPS_BOBINE},
    }
    return {"modele": nom, "emplacement": numero, "matiere": matiere, "couleurs": couleurs, "contexte": contexte}
