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

Quand le câblage a été vérifié, définir `NETGEAR_PORT_AMONT_FREEBOX` dans l’environnement du conteneur iPortail avec le numéro du port Ethernet **sur la Freebox**. Le réglage accepte un entier de 1 à 8, présent dans les ports remontés par la Freebox si cette liste est disponible. La valeur est facultative. Une valeur invalide est ignorée. Si la détection indique un port différent, le port déclaré détermine la branche. Les valeurs invalides et les conflits sont signalés dans le journal du serveur.

Recette navigateur avec Playwright installé hors du dépôt. Indiquer son module dans `PLAYWRIGHT_MODULE` et, pour WebKit, définir `PLAYWRIGHT_ENGINE=webkit`. Lancer `node modules/freebox/tests/reseau-rendu.mjs <dossier-captures> dock|page|deux`.
