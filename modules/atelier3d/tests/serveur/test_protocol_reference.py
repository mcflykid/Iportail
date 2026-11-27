"""Vérifie que chaque ordre envoyé au cloud Anycubic s'appuie sur une source documentée.

Référence officielle : `docs/protocole/reference/workbench.json`, extrait du code public de l'atelier
d'Anycubic Slicer Next par `outils/extract_workbench.py`. Un ordre absent de l'atelier reste
admis s'il est cité (entre accents graves) dans un document de `docs/`, avec sa source ou son
essai réel, comme le fait `docs/protocole/CLOUD-CAPABILITIES.md`.
"""

import ast
import json
import re
import unittest
from pathlib import Path

from anycubic_cloud_api.const.enums import AnycubicOrderID

APP = Path(__file__).resolve().parents[2] / "serveur"
DOCS = APP.parent / "docs"

# Ordres utilisés sans source documentée. Chaque entrée doit renvoyer à une issue ; la liste
# doit se vider, jamais s'allonger sans décision explicite.
KNOWN_GAPS = {
    1257: "réinitialisation d'usine (cloud_extras.py) : source et essai à documenter",
}


def _number(node):
    """Renvoie l'entier d'une constante numérique ou d'une chaîne de chiffres, sinon None."""
    if isinstance(node, ast.Constant):
        if type(node.value) is int:
            return node.value
        if isinstance(node.value, str) and node.value.isdigit():
            return int(node.value)
    return None


def used_orders():
    """Recense les numéros d'ordre construits par le code de production (tests exclus)."""
    found = {}

    def add(value, path):
        if value is not None:
            found.setdefault(value, set()).add(path.relative_to(APP).as_posix())

    for path in sorted(APP.rglob("*.py")):
        if path.name.startswith("test_") or path.name == "demo.py":
            continue
        for node in ast.walk(ast.parse(path.read_text(encoding="utf-8"))):
            if (
                isinstance(node, ast.Attribute)
                and isinstance(node.value, ast.Name)
                and node.value.id == "AnycubicOrderID"
            ):
                add(AnycubicOrderID[node.attr].value, path)
            elif isinstance(node, ast.Dict):
                for key, value in zip(node.keys, node.values, strict=True):
                    if isinstance(key, ast.Constant) and key.value == "order_id":
                        add(_number(value), path)
            elif isinstance(node, ast.keyword) and node.arg in ("order_id", "order"):
                add(_number(node.value), path)
            elif isinstance(node, ast.Call) and node.args:
                name = getattr(node.func, "attr", getattr(node.func, "id", ""))
                if "order" in name.lower() or name == "cloud_query":
                    add(_number(node.args[0]), path)
            elif isinstance(node, (ast.Assign, ast.Compare)):
                target = node.targets[0] if isinstance(node, ast.Assign) else node.left
                values = [node.value] if isinstance(node, ast.Assign) else node.comparators
                if isinstance(target, ast.Name) and target.id in ("order", "order_id"):
                    for value in values:
                        items = getattr(value, "elts", [value])
                        for item in items:
                            add(_number(item), path)
    return found


def official_orders():
    """Ordres présents dans l'atelier officiel, d'après la référence extraite."""
    reference = json.loads(
        (DOCS / "protocole" / "reference" / "workbench.json").read_text(encoding="utf-8")
    )
    return {int(order) for order in reference["ordres_cloud"]}


def documented_orders():
    """Ordres cités entre accents graves dans la documentation du projet.

    La note de référence est exclue : elle recense les écarts et ne prouve rien par elle-même.
    """
    text = "\n".join(
        path.read_text(encoding="utf-8")
        for path in DOCS.rglob("*.md")
        if path.name != "REFERENCE-ATELIER-OFFICIEL.md"
    )
    return {int(value) for value in re.findall(r"`(\d{1,4})`", text)}


class ProtocolReferenceTests(unittest.TestCase):
    """Empêche l'ajout d'un ordre cloud sans preuve officielle ni source documentée."""

    def test_collector_sees_core_orders(self):
        """Le recensement retrouve les ordres connus, sinon le contrôle serait vide."""
        orders = used_orders()
        for order in (2, 3, 4, 6, 1206, 1233):
            self.assertIn(order, orders)

    def test_every_used_order_has_a_source(self):
        """Chaque ordre utilisé est officiel, documenté ou listé comme écart connu."""
        allowed = official_orders() | documented_orders() | set(KNOWN_GAPS)
        missing = {
            order: sorted(paths) for order, paths in used_orders().items() if order not in allowed
        }
        self.assertEqual(
            missing,
            {},
            "Ordre sans source : l'ajouter à docs/protocole/CLOUD-CAPABILITIES.md avec sa preuve.",
        )

    def test_known_gaps_stay_current(self):
        """Un écart connu qui a reçu une source, ou qui n'est plus utilisé, sort de la liste."""
        documented = official_orders() | documented_orders()
        used = used_orders()
        for order in KNOWN_GAPS:
            with self.subTest(order=order):
                self.assertIn(order, used, "Ordre retiré du code : le retirer de KNOWN_GAPS.")
                self.assertNotIn(order, documented, "Ordre documenté : le retirer de KNOWN_GAPS.")


if __name__ == "__main__":
    unittest.main()
