"""Rend les modules du serveur importables par leur nom, comme lorsqu'ils s'exécutent."""

import sys
from pathlib import Path

RACINE = Path(__file__).resolve().parents[2]
# Le serveur importe ses modules à plat (`import server`) ; les tests suivent la même règle.
for dossier in (RACINE / "serveur", Path(__file__).resolve().parent):
    if str(dossier) not in sys.path:
        sys.path.insert(0, str(dossier))
