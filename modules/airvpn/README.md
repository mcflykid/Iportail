# AirVPN

Le module consulte le tunnel Gluetun, l’abonnement AirVPN et les sessions actives.
Le compte et, si besoin, le nom de l’appareil suivi se configurent dans Réglages → Compte et sécurité → AirVPN. Sans appareil épinglé, la fenêtre suit la session de la connexion Gluetun (même IP de sortie). Si Gluetun ne donne pas son IP, elle suit la première session du compte ; si aucune session ne porte cette IP, aucune n’est suivie. L’IP de sortie se dévoile sur demande. Les adresses VPN et IPv6 sont dans le détail repliable.

La connexion utilise l’origine Gluetun autorisée côté serveur
(`GLUETUN_URL` ou `GLUETUN_URL_ORIGINES`) et la clé Gluetun existante.
Le rôle Gluetun doit autoriser `GET /v1/vpn/status`,
`GET /v1/publicip/ip` et, pour afficher le premier port renseigné,
`GET /v1/portforward`.

## Crédit

Logo © AirVPN. [Ressources promotionnelles officielles](https://airvpn.org/promotionals/) · [PNG d’origine](https://airvpn.org/images/promotional/avatar.png).
