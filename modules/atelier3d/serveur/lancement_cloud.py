"""Prévol d’un fichier Cloud, calculé sur les réponses de l’imprimante et du G-code."""

import json
import re

from fichiers_cloud import entier
from releves import MODELES_KOBRA, boitiers, chiffre, couleur_rgb, modele_ace, objet, slots


def mise_a_jour(version):
    version = objet(version)
    return (version.get("is_updating") in (True, "1")
            or version.get("is_downloading") in (True, "1")
            or chiffre(version.get("update_progress")) in range(1, 100))


def prevol(cible, detail, fichier, gcode):
    identifiant, reference, _, nom = fichier
    machine = chiffre(cible.get("machine_type"))
    projet = objet(detail.get("project"))
    modele = cible.get("model")
    if (not isinstance(modele, str) or modele.strip().casefold().removeprefix("anycubic ") not in MODELES_KOBRA
            or not machine or chiffre(detail.get("id")) != chiffre(cible.get("id"))
            or chiffre(cible.get("device_status")) != 1 or chiffre(cible.get("is_printing")) != 1
            or chiffre(detail.get("device_status", 1)) != 1 or chiffre(detail.get("is_printing", 1)) != 1
            or ("project" in detail and detail["project"] not in (None, {})
                and chiffre(projet.get("print_status")) not in (2, 3))
            or mise_a_jour(detail.get("fw_version"))):
        raise ValueError("Imprimante indisponible")
    if (not nom.lower().endswith(".gcode") or not reference
            or entier(gcode.get("file_id"), 2**53 - 1) != identifiant
            or entier(gcode.get("gcode_id"), 2**53 - 1) != reference
            or chiffre(gcode.get("machine_class")) != machine):
        raise ValueError("Fichier incompatible")

    tranche = gcode.get("slice_param")
    if isinstance(tranche, str) and len(tranche) <= 64 * 1024:
        tranche = json.loads(tranche)
    matieres = objet(tranche).get("paint_infos")
    if not isinstance(matieres, list) or not 1 <= len(matieres) <= 8:
        raise ValueError("Filaments du fichier inconnus")
    filaments = {}
    for ligne in matieres:
        ligne = objet(ligne)
        index = entier(ligne.get("paint_index"), 15)
        matiere = ligne.get("material_type")
        quantite = ligne.get("filament_used")
        if (index is None or index in filaments or not isinstance(matiere, str)
                or not re.fullmatch(r"[a-zA-Z0-9][a-zA-Z0-9 +._/-]{0,31}", matiere)
                or type(quantite) not in (int, float) or not 0 <= quantite < 1_000_000):
            raise ValueError("Filament du fichier invalide")
        filaments[index] = (matiere, quantite, couleur_rgb(ligne.get("paint_color")))

    inventaire = detail.get("multi_color_box")
    if inventaire == [] and len(filaments) == 1:
        return {"fichier": nom, "bobines": ["Bobine externe · " + next(iter(filaments.values()))[0]],
                "correspondances": [], "filaments": filaments}
    ace = boitiers(inventaire)
    if not ace or len(ace) != (len(inventaire) if isinstance(inventaire, list) else 1):
        raise ValueError("Inventaire ACE ambigu")
    versions = detail.get("multi_color_box_version")
    versions = versions if isinstance(versions, list) else [versions]
    if any(mise_a_jour(version) for version in versions):
        raise ValueError("Mise à jour ACE")
    disponibles = {}
    for numero, boitier in ace.items():
        modele = modele_ace(boitier, None)
        positions = slots(boitier, modele)
        if not modele or positions is None or set(positions) != {1, 2, 3, 4}:
            raise ValueError("État ACE incomplet")
        for emplacement, valeurs in positions.items():
            couleurs = valeurs.get("couleurs") or []
            if valeurs.get("occupation") == "occupe" and valeurs.get("matiere") and len(couleurs) == 1:
                disponibles[numero * 4 + emplacement - 1] = (valeurs["matiere"], couleurs[0])

    noms, correspondances, affectes = [], [], set()
    for index, (matiere, quantite, couleur) in sorted(filaments.items()):
        choix = [i for i, (nom_slot, rgb) in disponibles.items()
                 if couleur and nom_slot.casefold() == matiere.casefold() and rgb == couleur]
        if len(choix) != 1 or choix[0] in affectes:
            raise ValueError("Correspondance ACE indisponible")
        position = choix[0]
        affectes.add(position)
        rgb = [int(couleur[i:i+2], 16) for i in (1, 3, 5)]
        noms.append(f"ACE {position // 4 + 1} · emplacement {position % 4 + 1} · {matiere}")
        correspondances.append({"ams_index": position, "paint_index": index, "material_type": matiere,
                                "filament_used": quantite, "ams_color": rgb, "paint_color": rgb})
    return {"fichier": nom, "bobines": noms, "correspondances": correspondances, "filaments": filaments}
