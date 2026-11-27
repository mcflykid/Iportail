# Application Freebox

L’application présente les informations que le lecteur natif Freebox du portail peut lire avec les droits déjà accordés : résumé système et fibre, Wi-Fi, appels, baux DHCP, redirections et capteurs/alarme Maison. Elle n’envoie aucune commande à la box.

Le portail ouvre `portail/freebox.js` avec `ouvrirFreebox()`. L’écran utilise uniquement les routes privées déjà protégées par session :

- `GET /admin/api/prive/serveur/freebox`
- `GET /admin/api/prive/freebox/details`
- `GET /admin/api/prive/appareil/freebox`

Les données visibles dépendent des permissions du jeton Freebox et du modèle de box. Les erreurs d’une section restent visibles dans cette section, sans masquer les autres informations qui ont pu être lues. Le jeton et l’identifiant d’application restent côté serveur.
