"""Contrôles communs des commandes qui exigent une machine au repos."""

from releves import MODELES_KOBRA, boitiers, chiffre, modele_ace, objet


def mise_a_jour(version):
    version = objet(version)
    return (version.get("is_updating") in (True, "1")
            or version.get("is_downloading") in (True, "1")
            or chiffre(version.get("update_progress")) in range(1, 100))


def verifier_machine_au_repos(cible, detail):
    projet = objet(detail.get("project"))
    modele = cible.get("model")
    if (not isinstance(modele, str) or modele.strip().casefold().removeprefix("anycubic ") not in MODELES_KOBRA
            or chiffre(detail.get("id")) != chiffre(cible.get("id"))
            or chiffre(cible.get("device_status")) != 1 or chiffre(cible.get("is_printing")) != 1
            or chiffre(detail.get("device_status", 1)) != 1 or chiffre(detail.get("is_printing", 1)) != 1
            or ("project" in detail and detail["project"] not in (None, {})
                and chiffre(projet.get("print_status")) not in (2, 3))
            or mise_a_jour(detail.get("fw_version"))):
        raise ValueError("Imprimante indisponible")


def ace_unique(detail):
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
    if not nom:
        raise ValueError("Modèle ACE inconnu")
    return boite, nom


def alimentation_au_repos(boite):
    alimentation = boite.get("feed_status")
    return (alimentation in (None, {})
            or chiffre(objet(alimentation).get("current_status")) in (0, 10, 11))
