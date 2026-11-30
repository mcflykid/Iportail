"""Données du module dans l’appdata du portail ; /appdata reste le chemin historique par défaut."""
import os
from pathlib import Path


def donnees(relatif):
    return Path(os.environ.get("ATELIER3D_DONNEES", "/appdata")) / relatif
