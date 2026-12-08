# SPDX-License-Identifier: GPL-3.0-or-later
"""Avis de manque de filament au prévol : le reste mesuré des bobines face au besoin du fichier.

Le principe (compter les bobines de relais de même matière et même couleur) est repris de l’ancienne
application autonome du même auteur (GPL-3.0-or-later) et réécrit pour la projection d’Iportail.
Le calcul ne lit que des mesures déjà qualifiées (`quantite_pct`, ACE 2 Pro) et ne lance rien.
"""

import math

# Le Cloud ne donne pas la masse de la bobine : l’estimation suppose une bobine nominale de 1 kg.
MASSE_NOMINALE_G = 1000
BESOIN_MAX_G = 100_000


def _nombre(valeur, minimum, maximum):
    return type(valeur) in (int, float) and math.isfinite(valeur) and minimum <= valeur <= maximum


def _restant_g(emplacement):
    """Grammes restants d’une bobine occupée dont le pourcentage est qualifié, sinon None."""
    if emplacement.get("occupation", {}).get("valeur") != "occupe":
        return None
    pourcentage = emplacement.get("quantite_pct", {}).get("valeur")
    return pourcentage * MASSE_NOMINALE_G / 100 if _nombre(pourcentage, 0, 100) else None


def manques_filament(ace, correspondances):
    """Renvoie un avis par bobine dont le reste (relais compris) est inférieur au besoin du fichier.

    `ace` est l’inventaire des relevés (`Releves.ace`), `correspondances` celles du prévol
    (`ams_index` = 4 × boîtier + emplacement − 1, `filament_used` en grammes)."""
    besoins = {}
    for ligne in correspondances:
        if not isinstance(ligne, dict):
            continue
        position, grammes = ligne.get("ams_index"), ligne.get("filament_used")
        # Choix volontaire : une ligne invalide est ignorée seule, les autres bobines restent contrôlées.
        if type(position) is not int or not _nombre(grammes, 0, BESOIN_MAX_G):
            continue
        besoins[position] = besoins.get(position, 0) + grammes
    avis = []
    for boite, contenu in sorted(ace.items()):
        emplacements = contenu.get("emplacements", {})
        relais_actif = contenu.get("mesures", {}).get("relais", {}).get("valeur") is True
        utilises = set()
        for numero, bobine in sorted(emplacements.items()):
            besoin = besoins.get(boite * 4 + numero - 1)
            reste = _restant_g(bobine)
            if besoin is None or reste is None or reste >= besoin:
                continue
            matiere, couleurs = bobine.get("matiere", {}).get("valeur"), bobine.get("couleurs", {}).get("valeur")
            relais = []
            if relais_actif and matiere and couleurs:
                for autre, candidate in sorted(emplacements.items()):
                    quantite = _restant_g(candidate)
                    if (autre != numero and boite * 4 + autre - 1 not in besoins and autre not in utilises
                            and quantite is not None and candidate.get("matiere", {}).get("valeur") == matiere
                            and candidate.get("couleurs", {}).get("valeur") == couleurs):
                        relais.append(autre)
                        utilises.add(autre)
                        reste += quantite
            if reste < besoin:
                avis.append({"code": "filament_insuffisant", "ace": boite + 1, "emplacement": numero,
                             "restant_g": math.floor(reste), "besoin_g": round(besoin, 1), "relais": relais})
    return avis
