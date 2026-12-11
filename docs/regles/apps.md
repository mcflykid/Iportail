# Règles des apps et des widgets

Résumé et autres règles : [AGENTS.md](../../AGENTS.md).

## Applications

Chaque application native possède un dossier dans `modules/<identifiant>/`. Son manifeste déclare son identifiant, son libellé et sa portée publique ou privée. Son interface, ses routes spécifiques, ses ressources et ses tests appartiennent au module. Le registre découvre les applications au démarrage. Les bibliothèques communes restent dans le socle lorsqu’elles sont utilisées par plusieurs modules ou widgets.

Dans `manifest.json`, `id` doit correspondre au nom du dossier et suivre le format `^[a-z][a-z0-9-]*$`. `portee` vaut `publique` ou `privee` et détermine si le module figure dans le catalogue public et peut occuper une page publique. Les manifestes livrés renseignent un libellé `nom` non vide. L’interface choisit ses libellés indépendamment.

Le booléen facultatif `sessionReelle` vaut `false` par défaut. Pour un module privé, `true` maintient l’obligation de session pour le catalogue et les ressources de l’application même en mode local sans mot de passe. Les routes serveur conservent leurs propres contrôles. Les placements enregistrés d’un module omis ou désactivé sont conservés dans la disposition et masqués par le catalogue actif.

Le catalogue d’apps (Réglages > Apps, voir `docs/catalogue-apps.md`) lit des champs facultatifs du manifeste : `libelle`, `categorie`, `description`, `version`, `iportailMin`, `prerequis[]`, `widgets[]`, `dependances[]`, `indispensable`, `sousTitre`, `aLaUne`, `nouveautes[]`, `donnees[]`, `emplacementDonnees` et `accesReseau[]`. Un champ facultatif invalide n’écarte jamais le module. `reglagesEffacables` est réservé aux modules optionnels qui possèdent exclusivement `DATA_DIR/modules/<id>/reglages.json`. Ce fichier peut être supprimé après désinstallation, par une action administrateur distincte et confirmée. Les modules optionnels vivent dans `distribution/<id>/` (collection immuable de l’image, empreintes dans `distribution/catalogue.json`, à régénérer avec `node outils/empreintes-distribution.mjs --ecrire`). L’installation enregistre seulement un état dans `DATA_DIR/modules-catalogue.json` ; `MODULES_DESACTIVES` reste prioritaire.

La recherche universelle (⌘K, `web/public/recherche.js`) lit les apps, widgets et réglages visibles dans la session. Une app y ajoute ses contenus en déclarant `"recherche": { "type": "Article" }` dans son manifeste et en exportant `rechercher(requete, { ouvrir })` de son `sources.mjs`. Ce fichier, point de branchement « sources », est chargé à la demande dans les deux rôles : le rôle public ne charge toujours aucun `module.mjs`, il ne doit donc contenir que des lectures, sans écriture. Les fournisseurs pas encore déménagés restent dans `server/recherche-routes.js`. Une déclaration sans fournisseur est ignorée, avec un diagnostic limité à l’ID du module. `GET /api/recherche?q=` (sans session) n’interroge que les modules publics actifs et ne renvoie que des données publiques ; `GET /admin/api/prive/recherche?q=` exige une vraie session et y ajoute les modules privés actifs (Serveur : services suivis). Requête de 100 caractères au plus, 1,5 s, 12 résultats ; un module désactivé ne renvoie rien.

Le dossier `portail/` et le fichier serveur `module.mjs` sont facultatifs. En rôle privé, le registre utilise les exports du module ou le résultat de `creerModule` si cette fonction est fournie. Un résultat vide écarte l’entrée. Un manifeste illisible ou invalide et une erreur d’initialisation écartent le module concerné avec un diagnostic limité à son ID. Une instance de rôle public retient uniquement les manifestes publics et ne charge aucun `module.mjs`.

Chaque module doit pouvoir être désactivé par `MODULES_DESACTIVES` ou omis de la construction. Tester le démarrage et le fonctionnement des autres apps après ce retrait. Les pages privées et les opérations d’écriture exigent une authentification serveur.

Le routeur des modules exige une vraie session, une origine exacte et l’en-tête `X-CSRF` de la session pour `POST`, `PUT`, `PATCH` et `DELETE`. Réserver `GET` et `HEAD` à la lecture.

**Contrat de module.** Le socle ne nomme aucune app ; une app n’importe que le socle et ses propres fichiers, jamais une autre app ; pas d’accès direct au système (`node:fs`, réseau, `node:child_process`, `fetch(` global, `process.env`) ni d’`innerHTML` dans `modules/**` ; une feuille d’app n’écrit ni couleur, ni ombre, ni rayon en dur et ne restyle pas les `.ios-*`. `test/contrat-modules.test.js` vérifie ces règles en moins d’une seconde.

**Porte du socle et outils.** Dans le navigateur, une app n’importe que `/app/socle.js`, qui réexporte `el`, `svg`, `api`, les fenêtres, la barre d’app, les gabarits de `visualisation.js`, `lireSource`… Côté serveur, elle importe `server/socle.js` (fonctions sans pouvoir : réponses HTTP, relevés, annulation) et reçoit le reste par `creerModule(outils)`, selon le champ `permissions` du manifeste (`server/prive/outils-modules.js`) : `internet` ou `reseau-local` donnent `transport` (transport épinglé, limité aux adresses publiques ou locales), `coffre` donne `coffre.lire(cle)` pour les seules clés listées dans `cles`, `stockage` donne `stockage` (lire, écrire, supprimer, lister) confiné à `DATA_DIR/modules/<id>/`, liens refusés, `sous-processus` donne `sousProcessus`. Une permission absente : l’outil est absent. `journal` et `versionPortail` sont toujours fournis. `environnement` et `donnees-portail` sont des droits hérités figés, qui ne peuvent que disparaître. Le manifeste porte `"contrat": 1` (un contrat inconnu écarte le module) et, s’il a des routes, `routes` : les préfixes réservés (`/admin/api/prive/<id>/`). Le routeur des modules ne confie à l’app aucune route hors de ses préfixes, et un préfixe reste réservé (404) quand l’app est désactivée. Une app qui déclare `internet` ou `reseau-local` dit dans `accesReseau` à quoi elle se connecte. Ses listes d’exceptions, figées sur l’existant, ne peuvent que baisser : corriger le code plutôt que relever un nombre. Les raisons et la suite sont dans [l’étude](../etude/architecture-modules.md).

Une app privée réservée aux sessions réelles peut déclarer une `interfacePrivee` dans son manifeste. Le socle découvre son icône (`chemins`), son écran (`ouvrirApp`) et ses `actions`, qui associent un contexte à un libellé. La bibliothèque reprend sa catégorie. Avec `"iconeNative": true`, la fiche et le lanceur utilisent les PNG clair et sombre de `assets/icons-v2/apps/` associés à son identifiant. Une vue hôte fournit `actionsModule(contexte, lireDonnees)`. Au clic, le socle charge l’app active et appelle son export `ouvrirAction(contexte, donnees, bouton)`. Une action de recherche peut déclarer ses `amorcesRecherche` et le `moduleRecherche` nécessaire à son exécution.

Pour conserver sa propre clé, une app déclare `MODULE_<ID>_API_KEY` dans `cles` avec la permission `coffre`. L’identifiant est en majuscules et ses tirets deviennent des soulignements. Seule cette app peut lire et écrire cette clé par ses outils. Le point serveur facultatif `complementBilan()` permet de remettre un texte déjà approuvé au prochain bilan programmé.

## Arborescence type d’une app

```
modules/<id>/
├── manifest.json          carte d’identité : nom, portée, widgets…
├── module.mjs             facultatif : partie serveur (rôle privé seulement)
├── sources.mjs            facultatif : lectures de données
├── routes.mjs             facultatif : routes privées, sous /admin/api/prive/<id>/
├── portail/
│   ├── <id>.js            écran de l’app
│   ├── <id>.css           style propre à l’app et à ses widgets
│   └── widgets/<nom>.js   un fichier par widget
├── tests/
│   ├── module.test.js     chargement, retrait par MODULES_DESACTIVES, rôle public
│   └── <nom>-rendu.mjs    recettes navigateur de l’app
└── README.md              facultatif : ce qu’il faut savoir pour reprendre l’app
```

Un agent qui travaille sur une app lit `manifest.json`, puis seulement les fichiers du rôle qui l’intéresse. Les apps existantes seront déménagées vers cette structure plus tard (étude, [§ 5.2 et § 8](../etude/architecture-modules.md)). `module.mjs` reste le seul fichier serveur chargé par le registre : il importe `routes.mjs` et `sources.mjs`.

**Budget de rafraîchissement** ([étude, § 5.5](../etude/architecture-modules.md)). Une app déclare ses lectures dans `"sources": [{ "id": "etat", "cible": "maison", "cadence": "freebox" }]` : `cible` vaut `local`, `maison` ou `internet` (planchers 5 s, 15 s et 5 min, `PLANCHERS` de `web/public/cadences-sources.js`) et `cadence` est une clé de `CADENCES`. Une cadence plus rapide que le plancher exige `justification` (texte) ; une limite du fournisseur se déclare par `"limite": { "appels": 300, "fenetre": 900 }` (secondes). Une déclaration invalide écarte l’app. `creerModule` reçoit alors `outils.source(id, charger)`, le cache partagé du socle : la cadence retenue est la plus lente entre celle de la source et le plancher de sa cible (le navigateur y ajoute le réglage de l’utilisateur), la limite est respectée, deux collectes simultanées au plus par app (au-delà, la dernière valeur est servie avec son âge), l’attente double après chaque échec jusqu’à dix fois la normale et revient au premier succès. Après une action de l’utilisateur, `lire.relireMaintenant()` côté serveur et `relireSource(chemin)` de `/app/socle.js` relisent au plus une fois toutes les 5 s par source. Le navigateur ne lit que l’onglet visible et les widgets à l’écran, partage une lecture entre widgets identiques et décale les cycles des sources de 3 s au plus.

Un widget d’app se déclare dans le manifeste, sous la forme `"widgets": [{ "id": "<type>", "nom": "…", "alias": ["<ancien type>"] }]`, et vit dans `portail/widgets/<id>.js`, qui exporte `monter(cadre, widget, emplacement)`. Le socle dessine le cadre et charge `portail/<id>.css` avant le premier rendu ; le widget le remplit avec les états et gabarits de `/app/socle.js` (`enteteWidget`, `etatWidget`, `montrerEtat`, `attendreListe`, `remplirListe`, `figureAffiche`…). L’identifiant et les alias sont les types déjà enregistrés dans les dispositions : ne jamais les renommer. Actualités est l’app modèle.

## Créer une app, un widget ou une source

Partir des générateurs plutôt que d’une copie à la main : ils posent une base conforme (manifeste valide, arborescence type, jetons du portail, nœuds texte, refus testés), n’écrasent jamais un fichier existant et acceptent `--plan` (rien n’est écrit) et `--racine <dossier>`. Ils affichent les étapes de branchement qui restent à faire.

- `node outils/nouveau/app.mjs <id> [--privee|--publique] [--serveur]` crée `modules/<id>/` : manifeste, interface minimale, test de chargement et de retrait par `MODULES_DESACTIVES` ; `--serveur` ajoute `module.mjs`, `routes.mjs` (route GET en lecture, rappel du contrôle d’écriture du routeur, privé seulement) et `sources.mjs`.
- `node outils/nouveau/widget.mjs <app> <nom>` crée dans une app existante le widget (petit, moyen, grand, états, aide), dans `portail/widgets/`, son style à la suite de `portail/<app>.css` et son test de rendu.
- `node outils/nouveau/source.mjs <nom> [--publique|--locale|--boucle-locale]` crée `server/sources/<nom>.js` et son test de refus (protocole, destination, redirection, délai, taille) sur le transport épinglé de `server/prive/sources/destinations.js`.

`test/generateurs.test.js` lance chaque générateur dans un dossier temporaire et exécute les tests produits ; le dépôt reste inchangé.
