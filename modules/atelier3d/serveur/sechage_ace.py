"""Prévol et profil fermé du séchage manuel sur un ACE unique."""

from prevol_machine import ace_unique, alimentation_au_repos, verifier_machine_au_repos
from releves import chiffre, objet

ETATS_AVANT_SECHAGE = {"secher": 0, "arreter-sechage": 1}
TEMPERATURE_C = 45
DUREE_MIN = 60


def prevol_sechage(action, cible, detail):
    if not isinstance(action, str) or action not in ETATS_AVANT_SECHAGE:
        raise ValueError("Ordre de séchage invalide")
    verifier_machine_au_repos(cible, detail)
    boite, nom = ace_unique(detail)
    sechage = objet(boite.get("drying_status"))
    if chiffre(sechage.get("status")) != ETATS_AVANT_SECHAGE[action] or not alimentation_au_repos(boite):
        raise ValueError("État ACE incompatible")
    resume = {"modele": nom}
    if action == "secher":
        resume.update(temperature=TEMPERATURE_C, duree=DUREE_MIN)
    # Le temps restant varie à chaque lecture. Les paramètres du cycle, eux, doivent rester les mêmes.
    contexte = (chiffre(objet(detail.get("project")).get("id")), chiffre(boite.get("model_id")),
                chiffre(sechage.get("duration")), chiffre(sechage.get("target_temp")))
    return {**resume, "contexte": contexte}
