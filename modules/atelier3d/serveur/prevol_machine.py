"""Contrôles communs des commandes qui exigent une machine au repos."""

from releves import MODELES_KOBRA, chiffre, objet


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
