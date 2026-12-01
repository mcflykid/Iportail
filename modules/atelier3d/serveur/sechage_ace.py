"""Prévol et profil fermé du séchage manuel sur un ACE unique."""

from prevol_machine import mise_a_jour, verifier_machine_au_repos
from releves import boitiers, chiffre, modele_ace, objet

ETATS_AVANT_SECHAGE = {"secher": 0, "arreter-sechage": 1}
TEMPERATURE_C = 45
DUREE_MIN = 60


def prevol_sechage(action, cible, detail):
    if not isinstance(action, str) or action not in ETATS_AVANT_SECHAGE:
        raise ValueError("Ordre de séchage invalide")
    verifier_machine_au_repos(cible, detail)
    inventaire = detail.get("multi_color_box")
    ace = boitiers(inventaire)
    if not ace or set(ace) != {0} or (isinstance(inventaire, list) and len(inventaire) != 1):
        raise ValueError("ACE unique requis")
    boite = ace[0]
    versions = detail.get("multi_color_box_version")
    versions = versions if isinstance(versions, list) else [versions]
    if any(mise_a_jour(version) for version in versions):
        raise ValueError("Mise à jour ACE")
    firmware = objet(versions[0]) if len(versions) == 1 else {}
    nom = modele_ace(boite, firmware.get("box_name") if chiffre(firmware.get("box_id")) == 0 else None)
    sechage = objet(boite.get("drying_status"))
    alimentation = boite.get("feed_status")
    if (not nom or chiffre(sechage.get("status")) != ETATS_AVANT_SECHAGE[action]
            or (alimentation not in (None, {}) and chiffre(objet(alimentation).get("current_status")) not in (0, 10, 11))):
        raise ValueError("État ACE incompatible")
    resume = {"modele": nom}
    if action == "secher":
        resume.update(temperature=TEMPERATURE_C, duree=DUREE_MIN)
    # Le temps restant varie à chaque lecture. Les paramètres du cycle, eux, doivent rester les mêmes.
    contexte = (chiffre(objet(detail.get("project")).get("id")), chiffre(boite.get("model_id")),
                chiffre(sechage.get("duration")), chiffre(sechage.get("target_temp")))
    return {**resume, "contexte": contexte}
