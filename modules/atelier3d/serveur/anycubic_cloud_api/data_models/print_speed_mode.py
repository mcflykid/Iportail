"""Modèle d’un mode de vitesse d’impression, avec libellé et code."""
from __future__ import annotations

from typing import Any


class AnycubicPrintSpeedMode:
    """Mode de vitesse d’impression : libellé et code entier."""
    __slots__ = (
        "_title",
        "_mode",
    )

    def __init__(
        self,
        title: str,
        mode: int,
    ) -> None:
        """Initialise le modèle et ses données locales depuis les paramètres fournis."""
        self._title = str(title)
        self._mode = int(mode)

    @classmethod
    def from_json(cls, data: dict[str, Any] | None) -> AnycubicPrintSpeedMode | None:
        """Construit AnycubicPrintSpeedMode depuis data ; renvoie None si data vaut None, lève KeyError si un champ requis manque."""
        if data is None:
            return None

        return cls(
            title=data['title'],
            mode=data['print_speed_mode'],
        )

    @property
    def title(self) -> str:
        """Libellé du mode ou de l’objet destiné à l’affichage."""
        return self._title

    @property
    def mode(self) -> int:
        """Code entier du mode de vitesse."""
        return self._mode

    @property
    def data_object(self) -> dict[str, str | int]:
        """Dictionnaire avec description (libellé) et mode (code)."""
        return {
            "description": self._title,
            "mode": self._mode,
        }

    def __repr__(self) -> str:
        """Renvoie une représentation de diagnostic du modèle ; peut contenir des données constructeur privées."""
        return (
            f"AnycubicPrintSpeedMode("
            f"title={self._title}, "
            f"mode={self._mode})"
        )

    def __eq__(self, other: object) -> bool:
        """Compare le code du mode avec celui d’un autre mode ou avec un objet convertible en entier ; False sinon."""
        if isinstance(other, AnycubicPrintSpeedMode):
            return self.mode == other.mode
        else:
            try:
                return bool(self.mode == int(other))  # type: ignore[call-overload]
            except Exception:
                pass

        return False
