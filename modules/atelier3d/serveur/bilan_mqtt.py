"""Bilan de la réception MQTT depuis l’abonnement (#807).

Un abonnement accepté par le broker ne prouve pas que les rapports arrivent. Ce bilan compte le sort de chaque
message (accepté, ancien, trop grand, illisible) et conclut une seule fois par abonnement, au journal, par un
code fixe : aucun message, messages tous écartés, ou messages sans relevé reconnu. Il ne garde ni sujet, ni
contenu, ni identifiant.
"""

import json

from constats_diagnostic import ecart_horloge

DELAI_BILAN_S = 90
# Un message retenu par le broker peut dater de plusieurs jours ; il n’est gardé que s’il est récent.
FRAICHEUR_RETENU_S = 120
TAILLE_ORDINAIRE = 128 * 1024
SORTS = ("accepte", "retenu_recent", "retenu_ancien", "trop_grand", "illisible")


def trier(retenu, charge, apercu_attendu, taille_apercu, maintenant):
    """Renvoie (sort, contenu) d’un message brut ; contenu vaut None quand le message est écarté.

    apercu_attendu : une demande de détail de fichier est en cours sur cette connexion, seule à pouvoir
    recevoir un rapport plus grand que l’ordinaire (jusqu’à taille_apercu)."""
    grand = len(charge) > TAILLE_ORDINAIRE
    if grand and (len(charge) > taille_apercu or not apercu_attendu):
        return "trop_grand", None
    try:
        contenu = json.loads(charge)
    except (ValueError, UnicodeError, RecursionError):
        return "illisible", None
    if not isinstance(contenu, dict) or (grand and (
            contenu.get("type") != "file" or contenu.get("action") != "fileDetails")):
        return "illisible", None
    if not retenu:
        return "accepte", contenu
    ecart = ecart_horloge(contenu.get("timestamp"), maintenant)
    if ecart is None or abs(ecart) > FRAICHEUR_RETENU_S:
        return "retenu_ancien", None
    return "retenu_recent", contenu


class BilanMqtt:
    def __init__(self, journal):
        self.journal = journal
        self.depuis = None
        self.compte = dict.fromkeys(SORTS, 0)
        self.releves = 0
        self.conclu = True

    def abonne(self, instant, refuses=0):
        """Nouvel abonnement : les compteurs repartent de zéro et un bilan sera tiré après DELAI_BILAN_S."""
        self.depuis = instant
        self.compte = dict.fromkeys(SORTS, 0)
        self.releves = 0
        self.conclu = False
        if refuses:
            self.journal("mqtt_abonnement_partiel")

    def arrete(self):
        self.depuis = None
        self.conclu = True

    def compter(self, sort):
        if self.depuis is None or sort not in self.compte:
            return
        self.compte[sort] += 1
        if sum(self.compte.values()) == 1:
            self.journal("mqtt_premier_message")

    def releve(self):
        if self.depuis is None:
            return
        self.releves += 1
        if self.releves == 1:
            self.journal("mqtt_premier_releve")

    def verifier(self, instant):
        """Conclut une seule fois par abonnement, une fois le délai écoulé."""
        if self.conclu or self.depuis is None or instant - self.depuis < DELAI_BILAN_S:
            return
        self.conclu = True
        if not sum(self.compte.values()):
            self.journal("mqtt_aucun_message")
        elif not self.compte["accepte"] + self.compte["retenu_recent"]:
            self.journal("mqtt_messages_ecartes")
        elif not self.releves:
            self.journal("mqtt_messages_non_reconnus")


async def sonder(envoyer, journal):
    """Demande d’état explicite sur un abonnement actif : la réponse ne peut arriver que par MQTT.

    Elle départage une imprimante silencieuse (la réponse arrive) d’une réception coupée (rien n’arrive)."""
    try:
        reponse = await envoyer()
    except Exception:
        journal("mqtt_sonde_refusee")
        return False
    if reponse is None:  # abonnement remplacé entre-temps : rien n’est parti
        return False
    code = reponse.get("code") if isinstance(reponse, dict) else None
    acceptee = type(code) is int and code == 1
    journal("mqtt_sonde_envoyee" if acceptee else "mqtt_sonde_refusee")
    return acceptee
