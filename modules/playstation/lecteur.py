"""Adaptateur de lecture PSN via la façade publique de PSNAWP."""
import json
import os
import sys


def lire(psnawp_factory=None):
    """Renvoie seulement les champs de profil, trophées et présence du compte propre."""
    if psnawp_factory is None:
        from psnawp_api import PSNAWP
        psnawp_factory = PSNAWP
    npsso = os.environ.get("PSN_NPSSO", "")
    if len(npsso) != 64 or not all(caractere.isalnum() or caractere in "_-" for caractere in npsso):
        raise ValueError("configuration indisponible")
    psnawp = psnawp_factory(npsso)
    return lire_client(psnawp, psnawp.user(online_id="me"), psnawp.me())


def lire_client(psnawp, utilisateur, client):
    """Réutilise le client PSNAWP vivant pour profiter de ses jetons et limites de débit."""
    profil = utilisateur.profile()
    resume = client.trophy_summary()
    # La visibilité de présence peut être masquée sans rendre le profil ni les trophées illisibles.
    try:
        presence = utilisateur.get_presence()
    except Exception:
        presence = {}
    presence_simple = presence.get("basicPresence", {}) if isinstance(presence, dict) else {}
    plateforme = presence_simple.get("primaryPlatformInfo", {})
    # « unavailable » décrit la disponibilité pour jouer, y compris avec une console hors ligne.
    disponibilite = presence_simple.get("availability")
    if disponibilite in (None, "unavailable", "available", "availableToPlay"):
        disponibilite = plateforme.get("onlineStatus") or disponibilite
    jeux = presence_simple.get("gameTitleInfoList", [])
    jeu = jeux[0] if jeux and isinstance(jeux[0], dict) else {}
    trophees = resume.earned_trophies
    return {
        "online_id": utilisateur.online_id,
        "avatars": profil.get("avatars", profil.get("avatarUrls", [])),
        "trophy_level": resume.trophy_level,
        "progress": resume.progress,
        "earned_trophies": {"platinum": trophees.platinum, "gold": trophees.gold,
                             "silver": trophees.silver, "bronze": trophees.bronze},
        "availability": disponibilite,
        "last_online": presence_simple.get("lastOnlineDate") or plateforme.get("lastOnlineDate"),
        "game_title": jeu.get("titleName"),
    }


def main():
    from psnawp_api import PSNAWP
    try:
        npsso = os.environ.get("PSN_NPSSO", "")
        if len(npsso) != 64 or not all(caractere.isalnum() or caractere in "_-" for caractere in npsso):
            raise ValueError("configuration indisponible")
        psnawp = PSNAWP(npsso)
        utilisateur = psnawp.user(online_id="me")
        client = psnawp.me()
        for commande in sys.stdin:
            if commande.strip() != "lire":
                continue
            try:
                donnees = lire_client(psnawp, utilisateur, client)
                sys.stdout.write(json.dumps(donnees, ensure_ascii=False, separators=(",", ":")) + "\n")
            except Exception:
                sys.stdout.write('{"erreur":true}\n')
            sys.stdout.flush()
    except Exception:
        # Le texte d’une exception tierce pourrait contenir des détails de session.
        sys.stderr.write("Lecture PlayStation indisponible\n")
        raise SystemExit(1)


if __name__ == "__main__":
    main()
