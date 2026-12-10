# Organisation d’Iportail

## Travailler sur le projet

Ces règles valent pour tout agent, quel que soit l’outil.

- **Dépôt public.** Tout ce qui est poussé est lisible par tous : code, commits, issues, PR, captures et journaux. N’y mettre aucune donnée réelle, aucun nom, aucune adresse, aucun hôte, aucun chemin d’installation, aucun secret. Les exemples et les tests emploient des données fictives.
- **Un lot, une branche, une PR.** Regrouper dans un même lot les corrections liées (un commit par correction à l’intérieur), plutôt qu’une PR par petit changement : chaque PR et chaque push relancent toute la CI, dont les machines gratuites sont limitées. Préparer et tester en local, puis pousser une fois. Partir de `origin/main` actualisé, dans une branche et un worktree dédiés. Ne pas empiler de branches, ne pas créer de branches d’intégration ou de « qualification », ne pas garder de travail non poussé d’un jour à l’autre. Avant de commencer, vérifier les issues et PR ouvertes pour éviter un doublon. Une branche est supprimée dès sa PR fusionnée ou fermée.
- **PR relues.** Une PR porte un lot cohérent, lie son issue (`Closes #…` seulement si les critères sont vérifiés) et donne le SHA testé, les commandes lancées et leurs résultats. La relecture et la CI portent sur ce même SHA. Fusion en squash.
- **Simplifier sans perte.** Préférer le code le plus court qui garde le même comportement : retirer le code mort, les doublons, les gardes redondantes et les conditions toujours vraies. Ne jamais affaiblir un test de garde ni un contrôle de sécurité pour simplifier.
- **Deux canaux.** Chaque fusion sur `main` publie l’image de développement `ghcr.io/mcflykid/iportail:dev` (et `dev-<SHA court>`), suivie par l’instance de recette. Une release `vX.Y.Z` publie `iportail:X.Y.Z` et `latest` ; elle se décide après la recette de l’image de développement. Voir [canaux et images](docs/canaux-docker.md).
- **Compte rendu honnête.** Distinguer données fictives, intégration sur `main`, image déployée et recette réelle. Signaler ce qui a échoué ou n’a pas été vérifié.
- Le [guide de travail](docs/travail-et-reprise.md) détaille les rôles, les tests, la relecture et la préparation d’une version.

## Applications

Chaque application native possède un dossier dans `modules/<identifiant>/`. Son manifeste déclare son identifiant, son libellé et sa portée publique ou privée. Son interface, ses routes spécifiques, ses ressources et ses tests appartiennent au module. Le registre découvre les applications au démarrage. Les bibliothèques communes restent dans le socle lorsqu’elles sont utilisées par plusieurs modules ou widgets.

Dans `manifest.json`, `id` doit correspondre au nom du dossier et suivre le format `^[a-z][a-z0-9-]*$`. `portee` vaut `publique` ou `privee` et détermine si le module figure dans le catalogue public et peut occuper une page publique. Les manifestes livrés renseignent un libellé `nom` non vide. L’interface choisit ses libellés indépendamment.

Le booléen facultatif `sessionReelle` vaut `false` par défaut. Pour un module privé, `true` maintient l’obligation de session pour le catalogue et les ressources de l’application même en mode local sans mot de passe. Les routes serveur conservent leurs propres contrôles. Les placements enregistrés d’un module omis ou désactivé sont conservés dans la disposition et masqués par le catalogue actif.

Le catalogue d’apps (Réglages > Apps, voir `docs/catalogue-apps.md`) lit des champs facultatifs du manifeste : `libelle`, `categorie`, `description`, `version`, `iportailMin`, `prerequis[]`, `widgets[]`, `dependances[]`, `indispensable`, `sousTitre`, `aLaUne`, `nouveautes[]`, `donnees[]`, `emplacementDonnees` et `accesReseau[]`. Un champ facultatif invalide n’écarte jamais le module. `reglagesEffacables` est réservé aux modules optionnels qui possèdent exclusivement `DATA_DIR/modules/<id>/reglages.json`. Ce fichier peut être supprimé après désinstallation, par une action administrateur distincte et confirmée. Les modules optionnels vivent dans `distribution/<id>/` (collection immuable de l’image, empreintes dans `distribution/catalogue.json`, à régénérer avec `node outils/empreintes-distribution.mjs --ecrire`). L’installation enregistre seulement un état dans `DATA_DIR/modules-catalogue.json` ; `MODULES_DESACTIVES` reste prioritaire.

La recherche universelle (⌘K, `web/public/recherche.js`) lit les apps, widgets et réglages visibles dans la session. Une app y ajoute ses contenus en déclarant `"recherche": { "type": "Article" }` dans son manifeste et un fournisseur dans le registre du socle (`server/recherche-routes.js`, car le rôle public ne charge aucun `module.mjs`). Une déclaration sans fournisseur est ignorée, avec un diagnostic limité à l’ID du module. `GET /api/recherche?q=` (sans session) n’interroge que les modules publics actifs et ne renvoie que des données publiques ; `GET /admin/api/prive/recherche?q=` exige une vraie session et y ajoute les modules privés actifs (Serveur : services suivis). Requête de 100 caractères au plus, 1,5 s, 12 résultats ; un module désactivé ne renvoie rien.

Le dossier `portail/` et le fichier serveur `module.mjs` sont facultatifs. En rôle privé, le registre utilise les exports du module ou le résultat de `creerModule` si cette fonction est fournie. Un résultat vide écarte l’entrée. Un manifeste illisible ou invalide et une erreur d’initialisation écartent le module concerné avec un diagnostic limité à son ID. Une instance de rôle public retient uniquement les manifestes publics et ne charge aucun `module.mjs`.

Chaque module doit pouvoir être désactivé par `MODULES_DESACTIVES` ou omis de la construction. Tester le démarrage et le fonctionnement des autres apps après ce retrait. Les pages privées et les opérations d’écriture exigent une authentification serveur.

Le routeur des modules exige une vraie session, une origine exacte et l’en-tête `X-CSRF` de la session pour `POST`, `PUT`, `PATCH` et `DELETE`. Réserver `GET` et `HEAD` à la lecture.

**Contrat de module.** Le socle ne nomme aucune app ; une app n’importe que le socle et ses propres fichiers, jamais une autre app ; pas d’accès direct au système (`node:fs`, réseau, `node:child_process`, `fetch(` global, `process.env`) ni d’`innerHTML` dans `modules/**` ; une feuille d’app n’écrit ni couleur, ni ombre, ni rayon en dur et ne restyle pas les `.ios-*`. `test/contrat-modules.test.js` vérifie ces règles en moins d’une seconde. Ses listes d’exceptions, figées sur l’existant, ne peuvent que baisser : corriger le code plutôt que relever un nombre. Les raisons et la suite sont dans [l’étude](docs/etude/architecture-modules.md).

## Code et données

Les configurations, comptes, clés, journaux, médias personnels, captures de production et bases d’exécution restent dans les volumes locaux. Les exemples du dépôt emploient des données fictives. Conserver les licences et les avis des composants tiers à côté du code distribué.

Ne pas employer `AbortSignal.any` côté serveur : sur Node 22, il retient de la mémoire à chaque appel et finit par arrêter le portail. Utiliser `reunirSignaux` (`server/sources/annulation.js`). Les services permanents des fichiers Compose déclarent `restart: unless-stopped`. Le journal (`memoire_releve`, `memoire_haute`) permet de suivre la mémoire.

Écrire des fonctions lisibles et des commentaires en français lorsque le choix mérite une explication. Ajouter un test pour chaque correction reproductible. Vérifier les fichiers indexés avant chaque envoi. Le dossier `test/exemples/` contient les jeux de migration et de démonstration nécessaires aux tests.

## Créer une app, un widget ou une source

Partir des générateurs plutôt que d’une copie à la main : ils posent une base conforme (manifeste valide, jetons du portail, nœuds texte, refus testés), n’écrasent jamais un fichier existant et acceptent `--plan` (rien n’est écrit) et `--racine <dossier>`. Ils affichent les étapes de branchement qui restent à faire.

- `node outils/nouveau/app.mjs <id> [--privee|--publique] [--serveur]` crée `modules/<id>/` : manifeste, interface minimale, test de chargement et de retrait par `MODULES_DESACTIVES` ; `--serveur` ajoute `module.mjs` (route GET en lecture, rappel du contrôle d’écriture du routeur, privé seulement).
- `node outils/nouveau/widget.mjs <app> <nom>` crée dans une app existante le widget (petit, moyen, grand, états, aide), sa feuille de style et son test de rendu.
- `node outils/nouveau/source.mjs <nom> [--publique|--locale|--boucle-locale]` crée `server/sources/<nom>.js` et son test de refus (protocole, destination, redirection, délai, taille) sur le transport épinglé de `server/prive/sources/destinations.js`.

`test/generateurs.test.js` lance chaque générateur dans un dossier temporaire et exécute les tests produits ; le dépôt reste inchangé.

## Interface et vérification

Pour toute nouvelle interface ou refonte, suivre le [canevas du portail de gestion](docs/direction-artistique.md). Le widget résume, l’app donne accès aux détails et aux options avancées. Vérifier les parcours existants et les infobulles.

Pour les changements d’interface, parcourir les écrans aux formats téléphone, tablette et bureau, en clair et sombre. Vérifier les libellés, les débordements, la navigation clavier, le tactile et le retour de focus. Les infobulles doivent rester lisibles aux bords, décrire la bonne donnée et se fermer de manière prévisible.

Consulter Modern Web Guidance avant un changement HTML, CSS ou JavaScript côté navigateur. Privilégier les API natives éprouvées et prévoir un repli local pour les interactions qui dépendent d’une API plus récente, en particulier dans Safari sur iPad.

Pour chaque bug confirmé, ouvrir une issue avec une reproduction sur données fictives, le résultat attendu et le test de régression. Fermer l’issue après vérification du correctif dans le dépôt. Avant de supprimer du code supposé orphelin, vérifier les imports dynamiques, les routes publiques et privées ainsi que les usages des widgets.

Lancer `npm run lint` (Biome, code de sortie 0) et la suite Node avant de terminer. Un fichier source ne dépasse pas 1000 lignes (`test/taille-fichiers.test.js`) : découper plutôt que d’agrandir. Les générateurs `outils/nouveau/` créent app, widget et source conformes. Pour un changement de lecteur Python, exécuter aussi ses tests et vérifier les widgets concernés dans le navigateur. Distinguer dans le compte rendu les résultats simulés et les essais sur du matériel réel.

## Sécurité

- Garder le rôle public en lecture seule, sans charger de `module.mjs` et sans route privée. Tester les routes, les ressources et les projections publiques avec et sans session.
- Exiger une vraie session pour les opérations sensibles. Toute écriture authentifiée exige une méthode dédiée, le contrôle d’origine et un jeton CSRF. Les modes d’essai sans mot de passe sont réservés au poste de développement sur boucle locale. Un réglage local ne délivre aucun jeton de session.
- Déployer l’administration en HTTPS avec un cookie Secure, une liste d’hôtes explicite et un proxy de confiance isolé. Vérifier la double authentification. Conserver la CSP stricte et les réponses privées hors cache.
- Traiter en données non fiables les entrées HTTP, les noms et textes d’appareils, les réponses réseau et les fichiers. Utiliser des nœuds texte pour le rendu. Borner la taille, le temps, la concurrence et le coût disque. Confiner les fichiers à un volume dédié et contrôler tous les composants du chemin, liens inclus.
- Pour chaque requête sortante, valider le protocole, l’origine et les adresses résolues selon le service. Connecter l’adresse vérifiée et contrôler chaque redirection. Vérifier TLS. Réserver les destinations LAN aux intégrations prévues et limiter les identifiants au service qui les utilise.
- Conserver clés, journaux et données d’exécution hors du dépôt et du contexte Docker. Utiliser des droits 0700 pour les répertoires sensibles et 0600 pour leurs fichiers. Protéger les révélations et exports de secrets et exclure les valeurs des journaux, erreurs, URL et captures.
- Exécuter le conteneur sans privilèges, avec les montages et capacités nécessaires au seul service. Utiliser un proxy Docker indépendant qui limite méthodes et routes. Lancer les sous-processus avec un exécutable désigné, des arguments séparés et un environnement réduit.
- Épingler les images et vérifier les empreintes des téléchargements de construction. Verrouiller les dépendances directes et transitives. Tester en local avec des données fictives les refus de session, d’origine, de destination et de chemin concernés par chaque changement.
