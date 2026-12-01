# SPDX-License-Identifier: GPL-3.0-or-later
"""Agrégats quotidiens UTC calculés sur un parcours borné de l’historique Cloud."""
import asyncio
from datetime import datetime, timedelta, timezone

PERIODES = (7, 30)
PAGES_MAX = 10


def jours_recents(aujourd_hui, jours):
    return [(aujourd_hui - timedelta(days=i)).isoformat() for i in range(jours)]


async def lire_jours(lire_page, aujourd_hui, jours):
    lignes = {jour: {"jour": jour, "impressions": 0, "minutes": None, "durees_connues": 0}
              for jour in jours_recents(aujourd_hui, jours)}
    premier_jour = min(lignes)
    vues = set()
    fiable = True
    ordre_decroissant = True
    dernier_depart = None
    complet = False
    try:
        async with asyncio.timeout(35):
            for page in range(1, PAGES_MAX + 1):
                resultat = await lire_page(page)
                if resultat["etat"] != "disponible":
                    break
                for fiche in resultat["impressions"]:
                    etat = fiche["etat"]
                    depart = (datetime.fromisoformat(fiche["depart"]).astimezone(timezone.utc)
                              if fiche["depart"] else None)
                    if depart is None or (dernier_depart is not None and depart > dernier_depart):
                        ordre_decroissant = False
                    if depart is not None:
                        dernier_depart = depart
                    if etat in ("en_cours", "preparation"):
                        continue
                    if depart is None:
                        fiable = False
                        continue
                    jour = depart.date().isoformat()
                    if jour not in lignes:
                        continue
                    reference = fiche.get("reference")
                    if etat not in ("terminee", "arretee") or not reference or reference in vues:
                        fiable = False
                        continue
                    vues.add(reference)
                    ligne = lignes[jour]
                    ligne["impressions"] += 1
                    if fiche["minutes"] is not None:
                        ligne["minutes"] = (ligne["minutes"] or 0) + fiche["minutes"]
                        ligne["durees_connues"] += 1
                # L’ancien atelier s’appuyait sur la pagination chronologique décroissante.
                # Une inversion ou une date manquante invalide cette preuve de couverture.
                borne_atteinte = (ordre_decroissant and dernier_depart is not None
                                  and dernier_depart.date().isoformat() < premier_jour)
                if borne_atteinte and fiable:
                    complet = True
                    break
                if not resultat["suite"]:
                    complet = fiable
                    break
    except TimeoutError:
        pass
    if not complet:
        for ligne in lignes.values():
            if ligne["impressions"] == 0:
                ligne["impressions"] = None
    return list(lignes.values()), complet
