# AirVPN

Le module consulte le tunnel Gluetun, l’abonnement AirVPN et les sessions actives.
Le compte se configure dans Réglages → Code et sécurité → AirVPN.

La connexion utilise l’origine Gluetun autorisée côté serveur
(`GLUETUN_URL` ou `GLUETUN_URL_ORIGINES`) et la clé Gluetun existante.
Le rôle Gluetun doit autoriser `GET /v1/vpn/status`,
`GET /v1/publicip/ip` et, pour afficher le premier port renseigné,
`GET /v1/portforward`.

## Crédit

Logo © AirVPN. [Ressources promotionnelles officielles](https://airvpn.org/promotionals/) · [PNG d’origine](https://airvpn.org/images/promotional/avatar.png).
