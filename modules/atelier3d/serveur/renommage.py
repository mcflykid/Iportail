# SPDX-License-Identifier: GPL-3.0-or-later
"""Nom d’imprimante Cloud : même règle pour l’affichage et pour la saisie."""
import unicodedata

LONGUEUR_MAX = 64


def nom_imprimante(valeur):
    """Nom normalisé de 1 à 64 caractères, sans caractère de contrôle ni invisible ; None sinon.

    Les catégories Unicode « C » couvrent contrôles, formats (inversions bidirectionnelles,
    espaces de largeur nulle), zones privées et caractères non attribués.
    """
    if not isinstance(valeur, str) or len(valeur) > 4 * LONGUEUR_MAX:
        return None
    nom = unicodedata.normalize("NFC", valeur).strip()
    if not 1 <= len(nom) <= LONGUEUR_MAX or any(unicodedata.category(c).startswith("C") for c in nom):
        return None
    return nom
