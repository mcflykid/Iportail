# Règles des apps et des widgets

Résumé et autres règles : [AGENTS.md](../../AGENTS.md).

## Applications

Chaque application native possède un dossier dans `modules/<identifiant>/`. Son manifeste déclare son identifiant, son libellé et sa portée publique ou privée. Son interface, ses routes spécifiques, ses ressources et ses tests appartiennent au module. Le registre découvre les applications au démarrage. Les bibliothèques communes restent dans le socle lorsqu’elles sont utilisées par plusieurs modules ou widgets.

Dans `manifest.json`, `id` doit correspondre au nom du dossier et suivre le format `^[a-z][a-z0-9-]*$`. `portee` vaut `publique` ou `privee` et détermine si le module figure dans le catalogue public et peut occuper une page publique. Les manifestes livrés renseignent un libellé `nom` non vide. L’interface choisit ses libellés indépendamment.

Le booléen facultatif `sessionReelle` vaut `false` par défaut. Pour un module privé, `true` maintient l’obligation de session pour le catalogue et les ressources de l’application même en mode local sans mot de passe. Les routes serveur conservent leurs propres contrôles. Les placements enregistrés d’un module omis ou désactivé sont conservés dans la disposition et masqués par le catalogue actif.

Le catalogue d’apps (Réglages > Apps, voir `docs/catalogue-apps.md`) lit des champs facultatifs du manifeste : `libelle`, `categorie`, `description`, `version`, `iportailMin`, `prerequis[]`, `widgets[]`, `dependances[]`, `indispensable`, `sousTitre`, `aLaUne`, `nouveautes[]`, `donnees[]`, `emplacementDonnees` et `accesReseau[]`. Les libellés de catalogue invalides sont ignorés. Le registre exige un minimum valide si `iportailMin` est présent. Il compare numériquement les trois composantes de cette version à la version du portail avant toute exécution, au démarrage et à l’activation. `reglagesEffacables` est réservé aux modules optionnels qui possèdent exclusivement `DATA_DIR/modules/<id>/reglages.json`. Ce fichier peut être supprimé après désinstallation, par une action administrateur distincte et confirmée. Les modules optionnels vivent dans `distribution/<id>/` (collection immuable de l’image, empreintes dans `distribution/catalogue.json`, à régénérer avec `node outils/empreintes-distribution.mjs --ecrire`). L’installation enregistre seulement un état dans `DATA_DIR/modules-catalogue.json` ; `MODULES_DESACTIVES` reste prioritaire.

La recherche universelle (⌘K, `web/public/recherche.js`) lit les apps, widgets et réglages visibles dans la session. Une app y ajoute ses contenus en déclarant `"recherche": { "type": "Article" }` dans son manifeste et en exportant `rechercher(requete, { ouvrir })` de son `sources.mjs`. Ce fichier, point de branchement « sources », est chargé à la demande dans les deux rôles : le rôle public ne charge toujours aucun `module.mjs`, il ne doit donc contenir que des lectures, sans écriture. Le registre fournit à chaque source son seul lecteur autorisé. Une déclaration sans fournisseur est ignorée, avec un diagnostic limité à l’ID du module. `GET /api/recherche?q=` (sans session) n’interroge que les modules publics actifs et ne renvoie que des données publiques ; `GET /admin/api/prive/recherche?q=` exige une vraie session et y ajoute les modules privés actifs (Serveur : services suivis). Requête de 100 caractères au plus, 1,5 s, 12 résultats ; un module désactivé ne renvoie rien.

Le dossier `portail/` et le fichier serveur `module.mjs` sont facultatifs. En rôle privé, le registre utilise les exports du module ou le résultat de `creerModule` si cette fonction est fournie. Un résultat vide écarte l’entrée. Un manifeste illisible ou invalide et une erreur d’initialisation écartent le module concerné avec un diagnostic limité à son ID. Une instance de rôle public retient uniquement les manifestes publics et ne charge aucun `module.mjs`.

Chaque module doit pouvoir être désactivé par `MODULES_DESACTIVES` ou omis de la construction. Tester le démarrage et le fonctionnement des autres apps après ce retrait. Les pages privées et les opérations d’écriture exigent une authentification serveur.

Le routeur des modules exige une vraie session, une origine exacte et l’en-tête `X-CSRF` de la session pour `POST`, `PUT`, `PATCH` et `DELETE`. Réserver `GET` et `HEAD` à la lecture.

**Contrat de module.** Le socle ne nomme aucune app ; une app n’importe que le socle et ses propres fichiers, jamais une autre app ; pas d’accès direct au système (`node:fs`, réseau, `node:child_process`, `fetch(` global, `process.env`) ni d’`innerHTML` dans `modules/**` ; une feuille d’app n’écrit ni couleur, ni ombre, ni rayon en dur et ne restyle pas les `.ios-*`. `test/contrat-modules.test.js` vérifie ces règles en moins d’une seconde.

**Porte du socle et outils.** Dans le navigateur, une app n’importe que `/app/socle.js`, qui réexporte `el`, `svg`, `api`, les fenêtres, la barre d’app, les gabarits de `visualisation.js`, `lireSource`… Côté serveur, elle importe `server/socle.js` (fonctions sans pouvoir : réponses HTTP, relevés, annulation et lecture JSON bornée avec le transport fourni par l’app (`lireJsonTransport`)) et reçoit le reste par `creerModule(outils)`, selon le champ `permissions` du manifeste (`server/prive/outils-modules.js`) : `internet` ou `reseau-local` donnent `transport` (transport épinglé, limité aux adresses publiques ou locales), `coffre` donne `coffre.lire(cle)` pour les seules clés listées dans `cles` et `coffre.lireSecret(cle)` pour un secret monté explicitement attribué à cette app par l’hôte, `stockage` donne `stockage` (lire, écrire, supprimer, lister) confiné à `DATA_DIR/modules/<id>/`, liens refusés, `sous-processus` donne `sousProcessus`, et `installation-locale` donne le canal local et l’espace temporaire du module auquel l’hôte a lié ce service. `actions-modules` permet de publier ou d’appeler une action explicitement déclarée dans `interface.actions`; le socle vérifie que le fournisseur et l’appelant sont actifs et que l’autorisation est encore valide. Une permission absente : l’outil est absent. `journal` et `versionPortail` sont toujours fournis. `environnement` et `donnees-portail` sont deux anciennes permissions désormais refusées. Le manifeste porte `"contrat": 1` (un contrat inconnu écarte le module) et, s’il a des routes, `routes` : les préfixes réservés (`/admin/api/prive/<id>/`). Le routeur des modules ne confie à l’app aucune route hors de ses préfixes, et un préfixe reste réservé (404) quand l’app est désactivée. Une app qui déclare `internet` ou `reseau-local` dit dans `accesReseau` à quoi elle se connecte. Ses listes d’exceptions, figées sur l’existant, ne peuvent que baisser : corriger le code plutôt que relever un nombre. Les raisons et la suite sont dans [l’étude](../etude/architecture-modules.md).

### Place occupée et lecteurs en veille

`stockage.mesurer()` renvoie `{ octets, plafond, alerte }` pour l’app. Le compteur additionne les fichiers ordinaires des emplacements attribués par le rangement actif, temporaires compris. Les lectures, écritures et suppressions de l’app restent confinées à son dossier de réglages du contrat.

Le plafond par défaut est de 256 Mio. L’hôte peut l’abaisser en octets entiers avec `MODULE_<ID>_PLAFOND_OCTETS` dans l’environnement du portail. L’ID est en majuscules et ses tirets deviennent des soulignements. Le journal privé avertit à 80 % et réarme l’alerte sous 75 %. Un remplacement réserve de quoi conserver simultanément l’original et le temporaire. Le refus porte le code `QUOTA_MODULE`. La limite de 32 Mio par fichier et un plafond de 10 000 entrées protègent également le volume.

Le verrou par app est commun aux processus qui partagent le volume. Une rafale d’écritures partage un inventaire. La réservation suivante recompte les fichiers après libération du verrou. L’Assistant passe par ce service, ainsi que l’enregistrement de l’encre HP dans les deux rangements.

Le portail privé relève aussi les dossiers des apps actives au démarrage puis à une minute d’intervalle entre deux passages. En rangement v1, le relevé couvre notamment le dossier `modules/<id>/` de la génération active. Il réutilise le plafond de l’app et borne le parcours à 10 000 entrées et 64 niveaux sous chaque racine. Il refuse les liens et les montages internes. Le contrôle des producteurs directs utilise le dernier relevé. Leur croissance peut donc dépasser le plafond entre deux passages.

Au plafond, Actualités ouvre sa base SQLite en lecture seule et refuse les écritures avec le statut HTTP 507. L’outil OPML hors ligne applique aussi ce contrôle lors de l’import et permet toujours l’export. L’Atelier maintient son lecteur Python et le suivi des impressions, suspend les écritures qui font croître son volume et permet toujours de dissocier le compte. Les écritures reprennent après un relevé sous le plafond. Le journal privé et Réglages → Apps distinguent les écritures suspendues des problèmes de stockage signalés pour les apps simplement mesurées. Les données existantes sont conservées.

En rôle privé, le lecteur Python PlayStation se termine après cinq minutes sans demande. Une lecture du cache prolonge sa présence. Les demandes pendant son arrêt attendent sa sortie et partagent la première lecture au réveil. `PSNAWP_VEILLE=0` désactive cette minuterie. L’Atelier conserve son suivi des impressions et des alertes.

### Pilote de la fiche de jeu

`IPORTAIL_ISOLER_FICHE_JEU=1` active le pilote Xbox au démarrage. Sous Alpine, un enfant Node éphémère exécute le constructeur et déclare la lecture de la fiche. Le cœur vérifie cette déclaration, garde les contrôles HTTP et appelle la source Xbox existante. Le processus enfant reçoit uniquement le code et l’identifiant du module. Il se termine avant la première requête. Le pilote reste désactivé par défaut pendant sa qualification.

Le lanceur utilise Python 3 fourni par l’image lorsqu’il est présent. Il exige un compte sans privilèges, la possibilité d’abandonner tout groupe supplémentaire, Landlock ABI 3 au minimum et seccomp sur aarch64 ou x86_64. Un refus du profil ou du constructeur écarte l’app avec son seul ID dans le diagnostic. Un échec du crochet `demarrer()` retire aussi l’instance et annule ses lectures.

## Brancher un module de contrat 1

| Déclaration ou export | Fonctionnement |
| --- | --- |
| `"interface": {}` | Le portail ouvre `portail/<id>.js` par `ouvrirApp({ source, autorise, autorisePrive })`. Vérifier `autorise()` après chaque attente. Les options `script`, `feuille` et `icone` désignent des fichiers du même dossier. Les images doivent aussi figurer dans `ressources` (16 PNG, JPEG avec extension `.jpg`, ou WebP au maximum). |
| `interface.pastille: true` | `suivrePastille(autorise, surveiller)` installe le suivi et renvoie la fonction de désabonnement. |
| `widgets[].formats` et `variantes` | Exemple de format `[[2,2],[4,2]]`. Une variante possède `id`, `nom` et `formats`. La galerie et le serveur utilisent les mêmes tailles. Les alias conservent les anciens types. Un nom revendiqué deux fois est retiré de la projection. Une feuille `portail/widgets/<id>.css` prime sur la feuille de l’app. |
| `lecturePublique: true` sur une app publique | Le registre appelle `sources.mjs` par `lirePublique({ chemin, parametres, ouvrir, signal })` sur GET ou HEAD sous `/api/modules/<id>`. Renvoyer des données publiables ou `null` pour une route inconnue. Avec `aliasLecturePublique: true`, la même lecture répond sous `/api/<id>` si ce nom est disponible. L’export facultatif `lireImagePublique({ id, ouvrir, signal })` peut renvoyer `{ type, octets }` sous `/image/<24 chiffres hexadécimaux>`. Les images raster sont limitées à 3 Mio. Le cache HTTP de lecture vaut `no-store`. Une réponse propre au visiteur peut déclarer `"cacheLecturePublique": "private, no-store"`. |
| `recherche: { "type": "Article" }` | `sources.mjs` exporte `rechercher(texte, { ouvrir, signal })`. L’hôte fournit le lecteur de l’instance active. Le retrait annule le signal et écarte les résultats en vol, même après réactivation. |
| `interface.actions` | Le fournisseur déclare les noms d’actions et les identifiants des modules qui peuvent les appeler. Avec la permission `actions-modules` des deux côtés, `executerActionModule(fournisseur, action, options)` passe par l’interface déclarée. Les routes serveur conservent leurs contrôles de session. |
| `reglages[]` | Une entrée déclare `id`, `titre`, `motsCles`, `portee` et `entree`. La portée est celle du module et l’entrée reprend son identifiant. Par défaut elle ouvre son écran. Avec `cible: "reglages"`, elle ouvre sa rubrique de Réglages. |
| `notifications[]` | Une déclaration possède `type`, `libelle`, `destination` (ID du module) et `detail`. Ce dernier vaut `null`, `{"type":"texte","max":80}` ou `{"type":"nombre","max":100}`. En rôle privé l’instance active peut appeler `notifier(type, detail)`. |
| `demarrer()`, `suspendre()`, `arreter()` | L’écoute privée démarre les collectes. La désactivation et l’arrêt libèrent les minuteurs et abonnements du module. Les constructeurs ne démarrent pas de collecte. |

Le DOM (`el`, `svg`), les fenêtres (`equiperFenetre`), la barre (`equiperBarreApp`), les groupes et contrôles (`groupe`, `rangee`, `interrupteur`, `segmente`) sont disponibles par `/app/socle.js`. Les couleurs, ombres et rayons viennent des variables CSS de la charte. Une app bâtit ses nœuds avec des propriétés texte. Côté serveur, utiliser la fonction renvoyée par `outils.transport(origine, options)` pour joindre cette origine. Toute écriture HTTP reste derrière la porte de session, d’origine et de CSRF du routeur.

Les capacités de reprise des données sont attribuées par l’hôte à leur propriétaire. Le lecteur Actualités reçoit sa base historique et deux clés de coffre bornées. Fichiers reçoit les opérations sur sa racine de documents et deux états séparés pour les préférences et les partages. Les modules qui déclarent seulement `stockage` restent limités à leur propre dossier.

Pour créer un exemple privé dans une copie de travail, ces deux commandes suffisent à déclarer l’écran et son premier widget.

```sh
node outils/nouveau/app.mjs carnet --privee --serveur
node outils/nouveau/widget.mjs carnet apercu
```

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
- `node outils/nouveau/widget.mjs <app> <nom>` crée dans une app existante le widget (petit, moyen, grand, états, aide), dans `portail/widgets/`, son style à la suite de `portail/<app>.css` et son test de rendu. Le générateur inscrit aussi son identifiant et ses formats dans le manifeste.
- `node outils/nouveau/source.mjs <app> <nom> [--publique|--locale|--boucle-locale]` crée `modules/<app>/sources/<nom>.mjs` et son test dans le paquet. Il inscrit la portée réseau et la cadence dans le manifeste. Le module instancie le lecteur avec ses outils injectés.

`test/generateurs.test.js` lance chaque générateur dans un dossier temporaire et exécute les tests produits ; le dépôt reste inchangé.
