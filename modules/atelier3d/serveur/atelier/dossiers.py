"""Données du module dans l’appdata du portail. Le chemin historique sert aux tests amont."""
import os
from pathlib import Path


def donnees(relatif):
    return Path(os.environ.get("ATELIER3D_DONNEES", "/appdata")) / relatif
