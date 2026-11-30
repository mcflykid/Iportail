# Application Freebox

L’application présente les informations que le lecteur natif Freebox du portail peut lire avec les droits déjà accordés : résumé système et fibre, Wi-Fi, appels, baux DHCP, redirections et capteurs/alarme Maison. Elle n’envoie aucune commande à la box.

Le portail ouvre `portail/freebox.js` avec `ouvrirFreebox()`. L’écran utilise uniquement les routes privées déjà protégées par session :

- `GET /admin/api/prive/serveur/freebox`
- `GET /admin/api/prive/freebox/details`
- `GET /admin/api/prive/appareil/freebox`

Les données visibles dépendent des permissions du jeton Freebox et du modèle de box. Les erreurs d’une section restent visibles dans cette section, sans masquer les autres informations qui ont pu être lues. Le jeton et l’identifiant d’application restent côté serveur.

## Rubrique Réseau

Depuis la fusion de l’app Réseau, Freebox porte aussi la topologie (Ethernet, switch Netgear, Wi-Fi), les filtres, les fiches d’appareils et leurs actions locales (renommer, ignorer, marquer comme connu : inventaire du portail uniquement, aucune commande vers la box). Fichier : `portail/reseau.js`. Route : `GET/POST /admin/api/prive/reseau` (session obligatoire, inchangée, aussi utilisée par les widgets réseau).

`ouvrirFreebox({ rubrique: 'Réseau' })` ouvre directement la rubrique. Les anciens placements « Réseau » (Dock, page, dossier), le widget réseau, le long appui Freebox, la recherche et les liens vers Réglages › Réseau y mènent ; voir `redirigerReseauHistorique` dans `web/public/modules-apps.js`. La disposition enregistrée n’est jamais réécrite.

Recette navigateur (Chromium + Playwright hors dépôt) : `node modules/freebox/tests/reseau-rendu.mjs <dossier-captures> dock|page|deux`.
