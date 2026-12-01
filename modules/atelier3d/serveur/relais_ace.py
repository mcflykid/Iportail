"""Prévol du remplacement automatique sur un ACE unique."""

from prevol_machine import ace_unique, alimentation_au_repos, verifier_machine_au_repos
from releves import chiffre, etat_relais, objet

ETATS_AVANT_RELAIS = {"activer-relais": False, "desactiver-relais": True}


def prevol_relais(action, cible, detail):
    if not isinstance(action, str) or action not in ETATS_AVANT_RELAIS:
        raise ValueError("Ordre de remplacement automatique invalide")
    verifier_machine_au_repos(cible, detail)
    boite, nom = ace_unique(detail)
    if etat_relais(boite) is not ETATS_AVANT_RELAIS[action] or not alimentation_au_repos(boite):
        raise ValueError("État du remplacement automatique incompatible")
    contexte = (chiffre(objet(detail.get("project")).get("id")), chiffre(boite.get("model_id")))
    return {"modele": nom, "contexte": contexte}
