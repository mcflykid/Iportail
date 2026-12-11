"""Adaptateur de lecture PSN via la façade publique de PSNAWP."""
import json
import os
import sys

try:
    from psnawp_api.core.psnawp_exceptions import PSNAWPAuthenticationError, PSNAWPForbiddenError, PSNAWPUnauthorizedError
except ImportError:
    PSNAWPAuthenticationError = PSNAWPForbiddenError = PSNAWPUnauthorizedError = ()


def acces_revoque(erreur):
    if isinstance(erreur, PSNAWPUnauthorizedError):
        return True
    # PSNAWP 3.1.0 utilise aussi cette classe pour les erreurs d’authentification sans cause précise.
    return isinstance(erreur, PSNAWPAuthenticationError) and str(erreur) == (
        "Your npsso code has expired or is incorrect. Please generate a new code!"
    )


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
    acces_presence = "accessible"
    try:
        presence = utilisateur.get_presence()
    except Exception as erreur:
        if acces_revoque(erreur):
            raise
        presence = {}
        acces_presence = "refused" if isinstance(erreur, PSNAWPForbiddenError) else "inaccessible"
    presence_simple = presence.get("basicPresence", {}) if isinstance(presence, dict) else {}
    if not isinstance(presence_simple, dict):
        presence_simple = {}
    plateforme = presence_simple.get("primaryPlatformInfo")
    if not isinstance(plateforme, dict):
        plateforme = {}
    statut_compte = presence_simple.get("onlineStatus")
    statut_compte = statut_compte if statut_compte in ("online", "offline") else None
    statut_plateforme = plateforme.get("onlineStatus")
    statut_plateforme = statut_plateforme if statut_plateforme in ("online", "offline") else None
    disponibilite = presence_simple.get("availability")
    disponibilite = (
        disponibilite
        if disponibilite in ("online", "offline", "available", "availableToPlay", "unavailable")
        else None
    )
    nom_plateforme = plateforme.get("platform")
    nom_plateforme = nom_plateforme if nom_plateforme in ("PS4", "PS5", "MOBILE_APP", "PSPC") else None
    # « unavailable » décrit la disponibilité pour jouer, y compris avec une console hors ligne.
    # Compatibilité avec les réponses PSNAWP qui publient seulement « offline ».
    # Cette valeur reste séparée du statut global du compte dans les champs diagnostiques.
    etat = statut_compte or statut_plateforme or disponibilite
    jeux = presence_simple.get("gameTitleInfoList", [])
    jeu = jeux[0] if isinstance(jeux, list) and jeux and isinstance(jeux[0], dict) else {}
    trophees = resume.earned_trophies
    return {
        "online_id": utilisateur.online_id,
        "avatars": profil.get("avatars", profil.get("avatarUrls", [])),
        "trophy_level": resume.trophy_level,
        "progress": resume.progress,
        "earned_trophies": {"platinum": trophees.platinum, "gold": trophees.gold,
                             "silver": trophees.silver, "bronze": trophees.bronze},
        "availability": etat,
        "presence_account_status": statut_compte,
        "presence_availability": disponibilite,
        "presence_platform": nom_plateforme,
        "presence_platform_status": statut_plateforme,
        "presence_access": acces_presence,
        "last_online": presence_simple.get("lastOnlineDate") or plateforme.get("lastOnlineDate"),
        "game_title": jeu.get("titleName"),
    }


def main():
    from psnawp_api import PSNAWP
    try:
        npsso = os.environ.get("PSN_NPSSO", "")
        if len(npsso) != 64 or not all(caractere.isalnum() or caractere in "_-" for caractere in npsso):
            raise ValueError("configuration indisponible")
        contexte = None
        for commande in sys.stdin:
            if commande.strip() != "lire":
                continue
            try:
                if contexte is None:
                    psnawp = PSNAWP(npsso)
                    contexte = psnawp, psnawp.user(online_id="me"), psnawp.me()
                donnees = lire_client(*contexte)
                sys.stdout.write(json.dumps(donnees, ensure_ascii=False, separators=(",", ":")) + "\n")
            except Exception as erreur:
                if acces_revoque(erreur):
                    contexte = None
                    sys.stdout.write('{"erreur":"acces_revoque"}\n')
                else:
                    sys.stdout.write('{"erreur":true}\n')
            sys.stdout.flush()
    except Exception:
        # Le texte d’une exception tierce pourrait contenir des détails de session.
        sys.stderr.write("Lecture PlayStation indisponible\n")
        raise SystemExit(1)


if __name__ == "__main__":
    main()
