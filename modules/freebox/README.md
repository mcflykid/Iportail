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

La carte reprend le libellé de l’application associée à la pastille Netgear et rapproche le commutateur des relevés Freebox par MAC, IP ou nom d’hôte configuré. `NETGEAR_NOM`, `NETGEAR_MODELE` et `NETGEAR_MAC` permettent de préciser son identité. Si un export JSON local est configuré via `NETGEAR_PORTS_URL`, la carte utilise ses `ports` et leurs `mac_list` pour afficher les branchements. L’export peut également fournir `name`, `model`, `mac` et `ip`.

Les trois réglages de câblage sont facultatifs. Ils se trouvent dans **Réglages → Conteneurs → Freebox → Accès à l’API** et sont enregistrés dans le coffre du volume de données (`/donnees` dans le conteneur). Les variables d’environnement ci-dessous servent de repli.

- **Port Freebox du switch Netgear** (`NETGEAR_PORT_AMONT_FREEBOX`) désigne le port sur la Freebox. Le réglage accepte un entier de 1 à 8, présent dans les ports remontés par la Freebox si cette liste est disponible. Une valeur invalide est ignorée. Si la détection indique un port différent, le port déclaré détermine la branche. Les conflits sont signalés dans le journal du serveur.

- **Autres appareils filaires derrière le Netgear** (`RESEAU_FILAIRES_VIA_NETGEAR=1`) convient aux réseaux où tous les appareils filaires qui ne figurent sur aucun port de la Freebox passent par le Netgear. Il faut que le switch soit détecté ou que son port amont soit déclaré. Les appareils dont le type de connexion est inconnu restent indéterminés. Le mode est désactivé par défaut.
- **Ports Freebox du NAS agrégé** (`RESEAU_PORTS_AGREGATION_NAS`) accepte deux numéros de ports Freebox distincts, séparés par une virgule. Utiliser ce réglage si la Freebox n’apprend l’adresse MAC que sur un des liens. Il complète la détection lorsque DSM identifie une seule interface agrégée, que les ports figurent dans le relevé Ethernet et qu’ils ne comprennent pas le port amont du switch. Laisser vide pour la détection automatique.

Dans l’interface, ouvrir **Freebox → Réseau** puis actualiser après 30 secondes si nécessaire. Si les variables d’environnement ont été modifiées, recréer le conteneur avec le même volume de données.

Recette navigateur avec Playwright installé hors du dépôt. Indiquer son module dans `PLAYWRIGHT_MODULE` et, pour WebKit, définir `PLAYWRIGHT_ENGINE=webkit`. Lancer `node modules/freebox/tests/reseau-rendu.mjs <dossier-captures> dock|page|deux`.
