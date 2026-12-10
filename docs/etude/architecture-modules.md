# Architecture des modules d'Iportail : étude préparatoire du lot 6

Étude du 2026-12-09. Elle prépare les fiches #883 (contrat de module), #884 (widgets d'apps ramenés dans leur module), #811 et #880 (découpage du cœur) et #885 (tests ciblés et police commune). Elle complète l'[étude des concurrents](../etude-concurrents.md) (#813), qui portait sur les fonctionnalités et les plaintes des utilisateurs, sans la refaire : ici, on regarde **comment les projets sont construits**.

## La contrainte qui tranche tout

Le propriétaire l'a formulée ainsi :

> « Je ne suis pas une armée de développeurs comme une grosse société. Il faut pouvoir développer le portail le plus facilement possible, en le moins de temps possible, avec le moins de quota IA possible. »

Il y ajoute : « faut rendre tout simple, identifiable facilement comme on fait actuellement », « il ne faut pas complexifier le portail », « Claude ou Codex doit pouvoir travailler dessus à tout moment, sans faire de bêtises » et « le portail doit ressembler au maximum à iOS ».

Chaque idée de cette étude est donc triée selon trois critères :

1. **Mise en place** : le temps qu'elle coûte une fois.
2. **Gain par app** : ce qu'elle fait gagner à chaque nouvelle app ou modification.
3. **Quota IA** : combien de fichiers un agent doit lire et combien de tests il doit lancer pour travailler sur une app.

Sont écartés d'office, parce qu'ils ne servent qu'aux grandes équipes : les micro-frontends, Module Federation, un magasin d'apps, plusieurs versions en parallèle d'une même API de module, les processus isolés par app et les micro-services. On préfère **une convention simple et un générateur plutôt qu'un mécanisme**, et **un test de garde plutôt qu'une couche d'abstraction**.

Contrainte technique, vérifiée en [section 5.1](#51-un-seul-conteneur-une-seule-application-node) : un seul conteneur, une seule application Node.

## Sommaire

1. [Où en est Iportail](#1-où-en-est-iportail)
2. [Volet 1 : les concurrents, vus de l'intérieur](#2-volet-1--les-concurrents-vus-de-lintérieur)
3. [Volet 2 : iOS et iPadOS, et leurs équivalents web](#3-volet-2--ios-et-ipados-et-leurs-équivalents-web)
4. [Volet 3 : comment on construit un portail web, de 1993 à aujourd'hui](#4-volet-3--comment-on-construit-un-portail-web-de-1993-à-aujourdhui)
5. [Proposition pour Iportail](#5-proposition-pour-iportail)
6. [Garder le portail simple à utiliser](#6-garder-le-portail-simple-à-utiliser)
7. [Reprise par n'importe quel agent](#7-reprise-par-nimporte-quel-agent)
8. [Ordre de réalisation](#8-ordre-de-réalisation)
9. [Ce qui reste incertain](#9-ce-qui-reste-incertain)
10. [Sources](#10-sources)

## 1. Où en est Iportail

Ce qui marche déjà bien, et qu'il faut garder :

- une app = un dossier `modules/<id>/` avec `manifest.json`, `portail/`, `module.mjs` facultatif et `tests/` ;
- le registre (`server/prive/modules.js`) découvre les apps au démarrage, écarte une app au manifeste invalide sans arrêter les autres, respecte `MODULES_DESACTIVES` et l'ordre des `dependances` ;
- le rôle public ne charge aucun `module.mjs` ;
- les générateurs `outils/nouveau/` produisent une app, un widget ou une source conformes ;
- le registre de cadences `web/public/cadences-sources.js`, partagé entre navigateur et serveur, et le planificateur `web/public/rafraichissement.js` ;
- les composants iPadOS communs de `web/admin/composants-ios.js` (listes groupées, options à coche) et les jetons de la charte, gardés par `test/jetons.test.js` ;
- `outils/selectionner-controles.mjs` et `outils/recettes-touchees.mjs`, qui choisissent déjà une partie des contrôles d'après les fichiers modifiés.

Ce qui coince, mesuré dans le dépôt au 2026-12-09 :

- **Le cœur connaît les apps par leur nom.** `creerModule` passe des outils différents selon l'identifiant (`id === 'atelier3d'`, `'freebox'`, `'airvpn'`, `'notifications'`, `'musique'`). `proprietaireRoute` liste à la main les routes de six apps. `server/index.js` contient des blocs propres à Actualités et Fichiers.
- **Les apps importent l'intérieur du cœur.** Des modules importent directement `server/securite.js`, `server/prive/coffre.js`, `server/chemins-donnees.js`, `server/prive/sources/freebox-native.js`, `web/public/affichage.js`, etc. Chaque déplacement dans le cœur peut casser une app.
- **Du code d'app vit dans le cœur.** `server/prive/sources/` compte environ 10 600 lignes, dont près de la moitié propres à une app (Apple TV, Freebox, PlayStation, Xbox, Synology, qBittorrent, Enedis, Hue, Aidot, HomeKit). Côté navigateur, `web/public/widgets.js` (2 393 lignes) importe une vingtaine de fichiers, dont des widgets d'apps (Freebox, Enedis, Maison, appareils). `web/public/style.css` fait 5 752 lignes.
- **Tout est relancé.** Environ 2 400 tests et toutes les recettes, soit une trentaine de minutes, pour une modification limitée à une app.
- **Treize fichiers dépassent 1 000 lignes** (#880), dont `server/index.js` (2 483 lignes, #811).

## 2. Volet 1 : les concurrents, vus de l'intérieur

### Home Assistant : le modèle le plus abouti, mais pensé pour des milliers de contributeurs

- **Manifeste** `manifest.json` par intégration : `domain` identique au nom du dossier et immuable, `dependencies` et `after_dependencies`, `requirements` (paquets en version exacte), `iot_class` (interrogation locale, poussée, cloud…), `integration_type`, `quality_scale`, `config_flow` (installation par l'interface).
- **Fichiers à rôle fixe** : `__init__.py`, un fichier par type d'entité (`sensor.py`, `light.py`), `config_flow.py`, `coordinator.py`, `strings.json` pour tous les textes. Certaines fonctions s'ajoutent **par la seule présence d'un fichier** : `diagnostics.py`, `repairs.py`, `backup.py`. On sait où chercher sans lire le code.
- **Le cœur dessine.** Une intégration ne fournit que des entités typées (capteur, interrupteur) et des textes ; l'interface les affiche de façon générique.
- **Rafraîchissement** par `DataUpdateCoordinator` : l'auteur fixe l'intervalle, l'interrogation n'a lieu que si une entité écoute, les demandes répétées sont regroupées, un échec rend les entités « indisponibles » et réessaie au tour suivant, une erreur d'identification arrête l'interrogation.
- **Vérification automatique** : l'outil `hassfest` valide chaque manifeste et l'échelle de qualité (Bronze, Silver, Gold, Platinum ; chaque règle est `done`, `todo` ou `exempt` avec un motif). Les tests vivent dans `tests/components/<domain>/`.
- **Ce qui casse** : des intégrations tierces refusées après une évolution du schéma ; une intégration tierce peut en remplacer une officielle du même nom et ne plus recevoir ses mises à jour.

**Pour Iportail.** *Reprendre* : les fichiers à rôle fixe, le manifeste vérifié par un test, le coordinateur qui ne lit que si quelqu'un regarde et regroupe les demandes. *Adapter* : l'échelle de qualité, réduite à une liste de contrôle de cinq lignes par app, sans niveaux. *Refuser* : les intégrations tierces installables et le remplacement par nom, inutiles pour un projet dont toutes les apps sont dans le dépôt.

### Homepage : petit, lisible, mais enregistrement à la main

- Un widget = `src/widgets/<x>/widget.js` (description), `component.jsx` (affichage), `proxy.js` facultatif, et leurs tests.
- **Registre écrit à la main** : il faut ajouter le widget dans `widgets.js` et `components.js`, par ordre alphabétique. Pas de découverte automatique.
- `widget.js` décrit l'API du service : modèle d'URL, **liste blanche des points d'accès** (`mappings`, `allowedEndpoints`), clés obligatoires de la réponse (`validate`), transformation (`map`).
- **Les secrets restent sur le serveur** : un relais (`proxyHandler`) fait l'appel avec la clé.
- **Le cadre est imposé** : `Container` (cadre et erreurs) et `Block` (étiquette et valeur), quatre champs au plus.
- Règles de contribution : lecture seule, une rangée de quatre blocs au plus, l'utilisateur ne règle pas la cadence, pas de relais sur mesure sauf nécessité.

**Pour Iportail.** *Reprendre* : la liste blanche des points d'accès, le cadre imposé, la limite de champs par widget, la cadence décidée par l'app et non par l'utilisateur. *Refuser* : le registre écrit à la main, source d'oublis et de conflits ; Iportail découvre déjà ses apps.

### Homarr : propre, mais un monorepo de grande équipe

- Paquets séparés : widgets, définitions, intégrations, API (tRPC), appels aux services avec cache Redis, tâches planifiées, WebSocket. Tout est assemblé en un seul déploiement.
- Un widget se déclare par `createWidgetDefinition` : icône, options, intégrations acceptées, codes d'erreur vers message, `refetchInterval`, `deferUntilVisible` (ne lire que s'il est visible).
- **Quatre fichiers de registre à mettre à jour** pour un widget (identifiant, lien avec l'intégration, chargeur, icône). Le lien widget–intégration sert aussi de frontière d'autorisation.
- Chaque appel a un délai et peut être annulé ; un résultat partiel est rendu si une seule source échoue.
- **Ce qui casse** : la dernière refonte a supprimé des exports sans compatibilité.

**Pour Iportail.** *Reprendre* : les codes d'erreur traduits en messages par le cadre, « ne lire que s'il est visible », le résultat partiel. *Refuser* : le monorepo à paquets, Redis, tRPC et les quatre registres : trop de fichiers à lire pour un agent.

### Dashy et Heimdall : la liberté sans garde-fou

- **Dashy** : widgets Vue compilés avec l'application, configurés en YAML. L'utilisateur choisit la cadence (`updateInterval` de 10 à 7 200 s). Par défaut, la lecture se fait **dans le navigateur**, et les options, clés comprises, partent vers le navigateur ; il faut un relais et des variables d'environnement pour cacher une clé.
- **Heimdall** : les « Enhanced apps » vivent dans un dépôt séparé. Une app = une classe PHP (`test()`, `livestats()`, `url()`) et deux gabarits (`config`, `livestats`). L'app dessine l'intérieur d'une tuile imposée.

**Pour Iportail.** *Reprendre* de Heimdall : la fonction `test()` (« essayer la connexion ») exigée de chaque app reliée à un service. *Refuser* : la lecture des services depuis le navigateur et les secrets envoyés au client (Dashy) ; un dépôt séparé pour les apps (Heimdall), qui disperse le travail.

### Nextcloud : contrat mûr, signature et démarrage en deux temps

- Manifeste `appinfo/info.xml` **validé par un schéma** : `id` identique au dossier, `version`, et surtout `dependencies/nextcloud@min-version/max-version`.
- **Démarrage en deux temps** : `register()` déclare (services, écouteurs, widgets) sans rien exécuter ; `boot()` s'exécute ensuite, léger. Les services ne sont créés qu'à la première demande.
- **Widgets de tableau de bord** : l'ancien mode laissait l'app dessiner ; depuis la version 27.1, `getItemsV2()` ne fournit que des éléments (titre, sous-titre, lien, icône) et **le tableau de bord les affiche avec un composant générique**. L'app fixe la cadence par `getReloadInterval()`.
- **Signature du code** : empreinte SHA-512 de chaque fichier dans `signature.json`, obligatoire sur le magasin.
- **Ce qui casse** : une version maximale dépassée lors d'une mise à jour bloque l'app.

**Pour Iportail.** *Reprendre* : le passage de « l'app dessine » à « l'app fournit des éléments, le cadre dessine », exactement la direction voulue pour les widgets ; le démarrage où l'on déclare avant d'agir. *Adapter* : les empreintes existent déjà pour `distribution/` (`distribution/catalogue.json`). *Refuser* : la version maximale, qui ne sert qu'aux apps livrées à part, et la signature par autorité, inutile quand l'image entière est signée et épinglée.

### FreshRSS : des points d'accroche nommés, sans isolation

- Une extension = `metadata.json` (`name`, `entrypoint`, `type` : pour tout le système ou par compte) et `extension.php`.
- Une trentaine de **points d'accroche nommés** (`EntryBeforeInsert`, `FeedBeforeActualize`, `MenuAdminEntry`…) avec une priorité.
- Les réglages passent par un formulaire POST avec jeton CSRF ; un réglage sensible peut **redemander le mot de passe**.
- Aucune isolation : la documentation avertit qu'une extension peut rendre FreshRSS inutilisable.

**Pour Iportail.** *Reprendre* : une liste courte et nommée de points de branchement, documentée en un seul endroit. *Refuser* : trente points d'accroche ; huit suffisent pour Iportail.

### Beszel : la cadence décidée au centre

- Deux programmes : un hub (interface et historique) et un agent par machine. Le hub fixe la cadence (60 s) et décale chaque machine de quelques secondes pour éviter les pics ; les collectes lentes (SMART, mises à jour) ont leur propre intervalle, d'une heure.
- Aucun mécanisme d'extension.

**Pour Iportail.** *Reprendre* : la cadence fixée au centre et le léger décalage pour éviter que tout parte en même temps. *Refuser* : un second programme ; Iportail lit les machines lui-même, dans le même conteneur.

### FileBrowser : le contre-exemple

- Seul point d'extension : des **commandes shell** lancées avant ou après une copie, un envoi ou une suppression. Désactivé par défaut après plusieurs failles d'injection, jugé non réparable par ses mainteneurs. Le dépôt est **archivé** : plus de correctif, même de sécurité.

**Pour Iportail.** *Refuser* : toute extension qui lance une commande fournie par l'utilisateur. Les sous-processus d'Iportail gardent un exécutable désigné et des arguments séparés.

### Grafana : la vraie isolation, et son abandon côté navigateur

- Manifeste `plugin.json` : `type` (app, source de données, panneau), `grafanaDependency` (plage de versions), `routes` (relais avec injection de jeton), rôles et droits.
- **Le serveur d'un plugin tourne dans un processus séparé** (gRPC) : sa panne n'emporte pas Grafana.
- Plugins signés, refusés par défaut s'ils ne le sont pas ; un validateur automatique tourne en CI.
- **Le bac à sable des interfaces de plugins, en préversion depuis la version 11.5, est abandonné** (annonce d'octobre 2026, retrait en 13.4).

**Pour Iportail.** *Reprendre* : le validateur automatique, sous forme de test. *Refuser* : les processus séparés (contraire au conteneur unique et coûteux) et tout espoir d'isoler du JavaScript dans la même page : même Grafana y renonce.

### Synthèse du volet 1

| Idée | Qui | Décision |
|---|---|---|
| Manifeste vérifié par une machine | HA, Nextcloud, Grafana | **Reprendre** (test de garde) |
| Fichiers à rôle fixe, découverts par leur présence | HA | **Reprendre** |
| Le cadre dessine, l'app fournit des éléments | HA, Nextcloud 27+, Homepage | **Reprendre** |
| Secrets et appels sur le serveur, liste blanche | Homepage, Homarr | **Reprendre** (déjà le cas) |
| Cadence fixée par l'app, regroupée au centre, seulement si visible | HA, Homarr, Beszel | **Reprendre** |
| « Essayer la connexion » par app | Heimdall, Grafana | **Reprendre** |
| Échelle de qualité | HA | **Adapter** en liste de contrôle courte |
| Registres écrits à la main | Homepage, Homarr | **Refuser** |
| Processus séparés, bac à sable navigateur | Grafana | **Refuser** |
| Magasin, signature par autorité, version maximale | Nextcloud, Grafana | **Refuser** |
| Commandes shell en extension | FileBrowser | **Refuser** |

## 3. Volet 2 : iOS et iPadOS, et leurs équivalents web

### Ce qu'iOS impose à une app

- **Bac à sable** : chaque app a son dossier de données (`Documents`, `Library`, `tmp`) et ne touche à rien d'autre ; le code de l'app est en lecture seule.
- **Info.plist** : la carte d'identité, une liste de clés lues par le système. Pour chaque ressource protégée (caméra, position, photos), l'app **doit écrire pourquoi** (`NS…UsageDescription`), sinon l'accès échoue. L'utilisateur peut retirer l'accès à tout moment dans Réglages, et l'app doit prévoir le refus.
- **Entitlements** : les capacités accordées (HomeKit, iCloud…), inscrites dans la signature. Ce qui n'est pas déclaré n'existe pas.
- **App Groups** : seul moyen officiel de partager des données entre deux apps d'un même éditeur, par un dossier commun déclaré.

### Les extensions : l'app fournit, le système dessine

- Une extension n'est pas une app : elle remplit **une tâche précise** à un **point d'extension** (Partager, widget, clavier…), le système la lance et l'arrête.
- **WidgetKit**. L'app fournit une **timeline** : des entrées datées, plus une règle de rechargement (`.atEnd`, `.after(date)`, `.never`). Le système dessine le widget aux tailles déclarées (petit, moyen, grand…), fournit un **aperçu** (`placeholder`) et une **capture rapide** pour la galerie. Le **budget** est de 40 à 70 rafraîchissements par jour, soit un toutes les 15 à 60 minutes ; l'app au premier plan ou une action de l'utilisateur n'en consomment pas. L'app peut demander une relecture (`reloadTimelines`). L'interactivité se limite à des **boutons et interrupteurs** reliés à une action déclarée ; pour le reste, un lien ouvre l'app.
- **App Intents** : l'app déclare ses actions et ses données une fois ; Siri, Spotlight, Raccourcis et les widgets les réutilisent sans code supplémentaire.
- **Spotlight** : l'app indexe ses contenus avec un identifiant unique, un domaine (l'app) et une date d'expiration.

### SwiftUI et le design system

- Les composants système (listes, feuilles, barres d'onglets, boutons) prennent **automatiquement** l'apparence et le comportement d'iOS, y compris le matériau Liquid Glass d'iPadOS 26. Apple demande de ne pas mettre ce verre dans le contenu, seulement dans la navigation et les commandes.
- L'app ne contrôle pas le rendu final des composants système : il dépend des réglages de l'appareil (taille du texte, contraste, mode sombre). C'est ce qui rend toutes les apps cohérentes.
- **Cycle de vie** : `scenePhase` dit si l'écran est actif, inactif ou en arrière-plan. Les tâches de fond sont déclarées à l'avance et **le système décide** quand les lancer.

### Les équivalents web, et leurs limites

| iOS | Équivalent dans le navigateur | Utilité pour Iportail |
|---|---|---|
| Composants système | Web Components (`customElements`) | Possible pour les composants du socle ; registre global, un nom par composant |
| Isolation des styles | Shadow DOM | Isole les styles, **pas la sécurité** ; gêne les infobulles et les jetons globaux |
| Info.plist | Manifeste PWA (`name`, `scope`, `icons`, `shortcuts`, `share_target`) | Déjà utilisé pour l'installation ; ne décrit pas des modules |
| Demande d'accès | Permissions API, `Permissions-Policy` | Vaut pour la page entière, pas pour une app d'Iportail |
| Bac à sable | `iframe sandbox`, CSP | Seule une iframe **d'une autre origine** isole vraiment ; coûteux (thème, focus, hauteur, routage) |
| Imports contrôlés | Import maps | Pourrait fixer le chemin des outils du socle ; non nécessaire |
| `scenePhase` | `visibilitychange`, `IntersectionObserver` | Déjà utilisé par le planificateur |

Côté serveur, Node ne sait pas isoler un module à l'intérieur d'un processus : son modèle de permissions (`--permission`) vaut pour le processus entier, et Node écrit lui-même qu'il ne protège pas contre du code malveillant ; le module `node:vm` « n'est pas un mécanisme de sécurité ».

### Ce qu'Iportail reprend, adapte ou refuse d'iOS

- **Reprendre l'organisation** : carte d'identité vérifiée (manifeste), permissions déclarées et expliquées (comme `NS…UsageDescription`), dossier de données par app, points de branchement nommés, **le socle dessine les composants et les widgets**, le socle décide des rafraîchissements dans un budget, aperçu de galerie exigé, interactivité du widget limitée à quelques boutons reliés à des actions déclarées.
- **Adapter** : les permissions ne sont pas une barrière du noyau mais une liste vérifiée par des tests ; le budget n'est pas « 40 à 70 par jour » mais une cadence minimale par type de source, puisque l'écran d'accueil d'Iportail est souvent affiché en continu.
- **Refuser** : les processus séparés, la signature par app, le magasin, Shadow DOM pour les widgets (il casserait les jetons et les infobulles communes sans apporter de sécurité).

## 4. Volet 3 : comment on construit un portail web, de 1993 à aujourd'hui

| Époque | Isolation | Branchement | Tests et mises à jour | Ce qui a échoué |
|---|---|---|---|---|
| **CGI, SSI, pages serveur** (1993-2005) | Un processus par requête : isolation totale mais chère | Un exécutable déposé dans `cgi-bin`, des `include` dans le HTML | Copie de fichiers sur le serveur, pas de contrat | Scripts avec les droits du serveur (faille PHF, Shellshock, `exec` de SSI). Passer à mod_php a fait gagner en vitesse mais un module planté emportait le serveur |
| **Portails grand public** : My Yahoo!, iGoogle (2005-2013), Netvibes (2005-2025) | Gadgets dans des **iframes** | Un fichier XML ou XHTML décrit le gadget et ses préférences ; le portail dessine le cadre | Le gadget est hébergé par son auteur et change sans prévenir | Fournisseurs de gadgets disparus, promesse « écrire une fois, partout » jamais tenue, usages partis vers les apps mobiles |
| **Portlets** JSR 168 (2003), JSR 286 (2008), WSRP | Conteneur Java ; WSRP = portlets distants par services web | Descripteur XML, deux phases (action, puis rendu), modes (vue, édition, aide), états de fenêtre (normal, réduit, agrandi) | Déploiement dans le conteneur du portail | Lourd, lent, enfermant chez le fournisseur ; WSRP limité en pratique, son implémentation libre abandonnée en 2010 |
| **Mashups** : Yahoo Pipes (2007-2015), OpenSocial (2007-2014) | Gadgets en iframe, bac à sable JavaScript | Spécification de gadgets commune à plusieurs réseaux sociaux | Implémentations de référence retirées | Gadgets compromis dès le lancement (un en 20 minutes), spécification incomplète sur la sécurité |
| **Applications d'une seule page** (2010-) | Aucune : un seul paquet JavaScript | Imports dans le code | Une seule version du cadre de travail, simple à tester | Le paquet grossit, chaque mise à jour touche tout |
| **Micro-frontends** : single-spa, Module Federation (2019-) | Par équipe ; iframes ou JavaScript chargé à l'exécution | « Configuration racine » qui monte et démonte chaque application ; modules exposés par des « remotes » | Livraison indépendante par équipe | Dépendances en double ou couplées par versions, développement isolé différent de la production, coût d'exploitation élevé ; conçu pour des organisations de plusieurs équipes |
| **Îles et Web Components** (2020-) | Chaque zone interactive s'active seule | Le serveur rend la page ; des éléments personnalisés reçoivent attributs et événements | Par composant | Isolation des styles partielle ; l'expérience reste à composer |
| **Tableaux de bord auto-hébergés** (aujourd'hui) | Aucune, dans le processus | Dossier par widget, ajouté au dépôt (Homepage), ou élément personnalisé chargé (cartes Home Assistant) | Livré avec l'image (Homepage) ; cartes tierces cassées quand les composants internes `ha-*` changent | Les API internes utilisées par les modules sans garantie |

### Leçons transversales

1. **Le contrat déclaratif dure, le code passe.** Gadgets XML, `portlet.xml`, manifestes : ce qui a survécu, c'est une fiche lisible que l'hôte valide avant de charger le code.
2. **L'hôte dessine le cadre** (titre, taille, états, erreurs, aide). C'était vrai pour iGoogle, les portlets et c'est vrai pour iOS.
3. **Un cycle de vie court** : déclarer, lire, afficher. Peu de crochets, aucun ordre caché entre modules.
4. **Dans un seul processus, l'isolation est logicielle** : délais, tailles bornées, erreurs contenues par module, désactivation possible. Les iframes isolent mieux mais coûtent cher et ne valent que pour du contenu non fiable.
5. **Une version partagée vaut mieux que des mises à jour indépendantes** pour un seul produit : Module Federation montre que partager des dépendances recrée un couplage. Une image unique avec toutes les apps est le bon modèle.
6. **Les outils offerts aux modules forment un contrat** ; tout le reste doit être marqué interne, sinon les modules s'y accrochent et cassent (cartes Home Assistant).
7. **Le code de tiers est hostile par défaut** : appels sortants par le serveur, jamais de secret dans le navigateur.
8. **Un widget lent ne doit pas bloquer la page** : chaque widget a son état « chargement » ou « erreur » dessiné par l'hôte.
9. **Un contrat petit et testé bat un standard ambitieux** : UWA, WSRP et OpenSocial ont disparu avec leurs plateformes.

**Pour Iportail.** *Reprendre* : le descripteur validé, le cadre dessiné par l'hôte, les états de fenêtre (petit, moyen, grand, agrandi en app), les deux phases « action » puis « affichage » (une écriture passe par une route avec CSRF, puis le widget relit). *Refuser* : iframes, portlets distants, micro-frontends, chargement de modules à l'exécution depuis l'extérieur.

## 5. Proposition pour Iportail

### 5.1 Un seul conteneur, une seule application Node

Tout ce qui suit tient dans le processus Node actuel :

- les apps restent des dossiers chargés au démarrage par le registre, dans le même processus ; aucune n'a son port, son conteneur, son service réseau ou sa base à elle ;
- les outils offerts aux apps sont des fonctions passées à `creerModule`, pas une API réseau ;
- widgets et écrans d'apps restent des fichiers JavaScript servis par le même serveur, chargés dans la même page : pas d'iframe, pas de Module Federation ;
- les sous-processus existants (lecteur Python de l'Atelier 3D, lecture Apple TV) restent des outils lancés par Node, avec un exécutable désigné et des arguments séparés. Le manifeste les déclare désormais, ce qui les rend visibles et testables.

Conséquence assumée : **une app qui tourne dans le même processus peut techniquement tout faire.** Ni Node ni le navigateur ne savent isoler un module dans un même processus ou une même page, et Grafana vient d'abandonner son bac à sable. L'isolation d'Iportail est donc faite **de conventions, de tests de garde et de relecture**, comme chez Home Assistant, Nextcloud et FreshRSS. C'est suffisant parce que toutes les apps sont dans le dépôt et relues ; ce ne le serait pas pour des apps téléchargées, ce qu'on refuse justement.

### 5.2 L'arborescence type d'une app

Même structure partout, même place pour chaque chose. On garde les noms actuels ; on ajoute seulement des places fixes pour les widgets, les sources et le style.

```
modules/<id>/
├── manifest.json          carte d'identité : nom, portée, permissions, widgets, sources
├── module.mjs             facultatif : partie serveur (rôle privé seulement)
├── sources.mjs            facultatif : lectures de données, appelées par le planificateur du socle
├── routes.mjs             facultatif : routes privées, sous le préfixe /admin/api/prive/<id>/
├── portail/
│   ├── <id>.js            écran de l'app
│   ├── <id>.css           style propre à l'app, chargé avec elle
│   └── widgets/
│       └── <nom>.js       un fichier par widget
├── tests/
│   ├── module.test.js     chargement, retrait par MODULES_DESACTIVES, rôle public
│   └── <nom>-rendu.mjs    recettes navigateur du module
└── README.md              facultatif : ce qu'il faut savoir pour reprendre l'app
```

Un agent qui travaille sur une app lit `manifest.json`, puis seulement les fichiers du rôle qui l'intéresse. Les générateurs `outils/nouveau/` produisent cette structure.

### 5.3 Le contrat de module, version 1

On garde le mot « socle » du projet pour tout ce qui est commun. Le contrat a **une seule version vivante** : si un outil du socle change, toutes les apps sont converties dans le même lot (elles sont toutes dans le dépôt).

#### Le manifeste

Les champs actuels restent. On ajoute :

| Champ | Exemple | Rôle |
|---|---|---|
| `contrat` | `1` | Version du contrat suivie. Le registre écarte un module à contrat inconnu, avec un diagnostic limité à son identifiant. |
| `permissions` | `["internet", "reseau-local", "coffre", "stockage", "sous-processus"]` | Ce que l'app a le droit de recevoir. Le socle ne lui passe que les outils correspondants. |
| `widgets` (forme détaillée) | `[{ "id": "atelier3d", "nom": "Atelier 3D", "tailles": ["petit", "moyen"], "source": "etat" }]` | Widgets proposés, avec les identifiants actuels pour garder les placements enregistrés. La forme texte actuelle reste acceptée pendant la transition. |
| `sources` | `[{ "id": "etat", "cible": "reseau-local", "cadence": "serveur" }]` | Données lues par les widgets, avec une cadence prise dans `CADENCES` et leur cible. |
| `routes` | `"/admin/api/prive/atelier3d/"` | Préfixe réservé. Remplace la liste écrite à la main dans `proprietaireRoute`. |
| `recherche` | `{ "type": "Article" }` | Inchangé. |

Les textes du catalogue (`donnees`, `accesReseau`…) restent tels quels pour l'affichage. Un test vérifie qu'ils correspondent aux permissions : une app qui déclare `internet` doit dire dans `accesReseau` à quoi elle se connecte, comme une app iOS doit expliquer pourquoi elle veut la caméra.

#### Les points de branchement

Une app ne se branche au socle que par ces huit points, tous trouvés **par la présence d'un fichier ou d'un champ** :

1. **Écran d'app** : `portail/<id>.js` (déjà en place).
2. **Widgets** : `portail/widgets/<nom>.js`, déclarés dans `widgets`.
3. **Sources** : `sources.mjs`, déclarées dans `sources`.
4. **Routes privées** : `routes.mjs`, sous le préfixe déclaré, derrière le routeur des modules (session, origine exacte, `X-CSRF` inchangés).
5. **Recherche** ⌘K (déjà en place).
6. **Réglages** : une rubrique, au plus un écran (voir [section 6](#6-garder-le-portail-simple-à-utiliser)).
7. **Notifications** : la fonction `notifier` reçue du socle.
8. **Style** : `portail/<id>.css`, jamais dans `style.css`.

#### Ce que le socle dessine, ce que l'app fournit

C'est la leçon commune d'iOS, d'iGoogle, des portlets, de Nextcloud 27 et de Homepage. Elle sert aussi la consigne « ressembler au maximum à iOS » : **une app ne redessine jamais un composant commun, elle le reçoit du socle.** Les apps se ressemblent alors automatiquement, et un agent ne peut pas s'écarter du style.

| Le socle dessine et décide, fidèle à iPadOS 26 | L'app fournit |
|---|---|
| Le cadre du widget : carte, verre, coins, titre, tailles | Les données, rangées dans un gabarit |
| Les états : chargement, sans données, erreur avec « Réessayer », verrouillé, réservé au privé | Le texte d'erreur propre à l'app, au besoin |
| Les gabarits : chiffre principal, liste, jauge, mini-courbe, grille d'affiches (à partir de `web/public/visualisation.js`) | Un dessin libre seulement si aucun gabarit ne convient, avec `el`, `svg` et les jetons |
| Listes groupées, interrupteurs, options à coche, feuilles, barres d'onglets, barre d'app, boutons, fenêtres (`composants-ios.js`, `fenetres.js`) | Le contenu de ces composants |
| Le rythme des lectures, leur partage, l'âge du relevé | La fonction de lecture et l'heure réelle du relevé |
| L'aperçu de galerie à partir de données d'exemple | Les données d'exemple |

#### Les outils du socle

Une app n'importe **que** les outils du socle et ses propres fichiers.

- **Serveur** : l'objet reçu par `creerModule(outils)`, selon les permissions : `journal`, `stockage` (confiné à `DATA_DIR/modules/<id>/`), `coffre` (clés de l'app seulement), `transport` (transport épinglé et destinations validées), `notifier`, `sousProcessus`, `versionPortail`.
- **Navigateur** : un seul fichier d'entrée, par exemple `web/public/socle.js`, qui réexporte `el`, `svg`, `api`, les gabarits, les composants iPadOS, les fenêtres, `lireSource` et les jetons.

Ces outils sont d'abord de **simples réexportations** des fonctions existantes : pas de nouvelle couche, juste une porte unique, que le test de garde surveille.

Réalisé à l'étape 4 (#883) : `web/public/socle.js`, `server/socle.js` pour les fonctions sans pouvoir (réponses HTTP, relevés, annulation) et `server/prive/outils-modules.js` pour les outils donnés selon les permissions. `notifier` n'existe pas encore : le cœur n'a pas de fonction générique à réexporter. Les accès propres à une app que le cœur garde encore (Atelier 3D, AirVPN, Notifications, consoles) passent par `services[id]` de l'hôte, jusqu'au déménagement de l'étape 6.

Réalisé à l'étape 5 (#883, #884, #889) : cadre, états et gabarits de widgets dans `web/public/visualisation.js` (`cadreWidget`, `enteteWidget`, `etatWidget`, `montrerEtat`, `attendreListe`, `remplirListe`, `affiche`, `figureAffiche`) et `chargerFeuille` (`web/public/feuilles.js`) pour toute feuille d'app, tous réexportés par `socle.js`. Actualités, app modèle, a déménagé de bout en bout : widget dans `portail/widgets/actualites.js`, découvert par le champ `widgets` du manifeste (mêmes types de placement), style dans `portail/actualites.css` (valeurs propres en jetons `--actualites-*`), démonstration et recherche dans `sources.mjs`. Le rôle public charge le `sources.mjs` d'une app publique, jamais son `module.mjs`. Restent dans le socle pour Actualités : l'icône d'accueil et sa pastille (dessinées avant tout chargement d'app), cinq règles partagées avec le widget Activité (`.carte.actu, .carte.act`…) et les routes `/api/actualites` de `server/index.js`.

### 5.4 L'isolation par conventions et tests de garde

Des tests de quelques secondes, lancés à chaque changement. Chaque liste d'exceptions est figée sur l'existant et ne peut que diminuer, comme dans `test/taille-fichiers.test.js`.

| Règle | Test de garde |
|---|---|
| Le socle ne nomme aucune app | Aucun `modules/<id>` ni `id === '<app>'` hors du registre |
| Une app n'importe que le socle | Imports de `modules/**` limités au socle et au module lui-même |
| Une app n'importe pas une autre app | Même analyse ; passer par `dependances` |
| Pas d'accès direct au système | Pas de `node:fs`, `node:net`, `node:child_process`, `fetch(` global ni `process.env` dans `modules/**` hors liste figée |
| Écriture confinée | Le `stockage` refuse tout chemin hors `DATA_DIR/modules/<id>/`, liens compris |
| Routes dans le préfixe | Le routeur des modules refuse le reste ; test par module |
| Écriture protégée | Chaque route `POST`, `PUT`, `PATCH`, `DELETE` d'une app est refusée sans session, sans origine exacte ou sans `X-CSRF` |
| Rôle public | Aucun `module.mjs` chargé, aucune route privée, pour chaque module |
| Retrait | Démarrage avec `MODULES_DESACTIVES=<id>` pour chaque module : les autres répondent |
| Style iPadOS | Pas de couleur, d'ombre ni de rayon en dur dans les feuilles d'app (extension de `test/jetons.test.js`) ; pas de redéfinition des classes `.ios-*` ; sélecteurs préfixés par la classe de l'app |
| Rendu sûr | Pas d'`innerHTML` ni d'`insertAdjacentHTML` dans `modules/**` |
| Taille | 1 000 lignes au plus par fichier, 600 visés |
| Données réelles | `outils/verifier-publication.mjs` étendu aux nouveaux dossiers |

Un **seul fichier** de test, `test/contrat-modules.test.js`, regroupe ces règles. Un agent qui casse une règle reçoit un message en français qui dit quoi faire.

### 5.5 Le budget de rafraîchissement

Iportail a déjà le mécanisme : `rafraichissement.js`, `cadences-sources.js`, les caches serveur. Le contrat le généralise sans nouvelle couche :

1. **L'app propose, le socle décide** (comme WidgetKit). Une source choisit une cadence dans `CADENCES` ; le socle prend la plus lente entre celle-ci, le plancher de sa cible et le réglage de l'utilisateur.
2. **Planchers** : local 5 s, réseau de la maison 15 s, internet 5 min. Plus rapide doit être justifié dans le manifeste.
3. **Seulement ce qui se voit** : onglet visible, widget à l'écran, réponse partagée entre widgets identiques (déjà le cas).
4. **Garde-fous serveur par app** : 2 lectures simultanées au plus, délai et taille bornés par le transport. Au-delà, la dernière valeur est servie avec son âge.
5. **Échecs ralentis** : la cadence double après chaque échec, jusqu'à dix fois la normale, puis revient au premier succès.
6. **Relire maintenant** après une action de l'utilisateur, comme `reloadTimelines`, au plus une fois toutes les 5 s par source.
7. **Décalage** de quelques secondes entre sources au démarrage, comme Beszel, pour éviter les pics.

### 5.6 La carte des tests ciblés

On étend `outils/selectionner-controles.mjs` plutôt que d'écrire un nouvel outil. Une commande unique, `npm run verifier`, lit `git diff` et affiche ce qu'elle lance et pourquoi. Elle se comporte pareil sur Mac et sous Linux.

| Fichiers modifiés | Tests lancés |
|---|---|
| `modules/<id>/**` seulement | Tests du module, ses recettes, `test/contrat-modules.test.js` et tests de sécurité des routes |
| Outils du socle (`socle.js`, outils serveur) | Tests du socle, contrat, et tests de **tous** les modules |
| Cadre des widgets, gabarits, composants iPadOS | Recettes de rendu de tous les widgets |
| Routeur, sessions, sécurité, coffre, registre | Tout |
| `package.json`, verrous, `Dockerfile`, `outils/`, CI | Tout |
| `docs/` seulement | Lint et liens |
| Avant chaque envoi et sur `main` | Tout, toujours |

Deux garde-fous empêchent la carte de mentir : un test vérifie que **chaque fichier de test appartient à une zone**, et la CI garde la suite complète sur `main`. La **police commune** des rendus de test (#885), une police libre embarquée dans les recettes, rend les mesures identiques sur Mac et sous Linux sans changer celle du produit.

### 5.7 Le découpage du cœur en briques nommées

**Limite** : 600 lignes visées par fichier créé, 1 000 au maximum, liste d'exceptions vide à la fin de #811 et #880. Chaque brique porte un nom qui dit ce qu'elle fait, et les dépendances vont dans un seul sens : les routes dépendent des services, rien du socle ne dépend d'une app.

| Brique | Rôle | Origine |
|---|---|---|
| `server/index.js` | Point d'entrée : assemblage et démarrage, **300 lignes au plus** | #811 |
| `server/application/` | Assemblage, démarrage, arrêt, accès local | plan #811 |
| `server/routage.js` | Porte commune : hôtes, relais, apps, pages, fichiers statiques | plan #811 |
| `server/admin/` | Routeur privé (ordre des contrôles en un seul endroit) et `routes-<domaine>.js` | plan #811 |
| `server/publique/` | API publique, partages, vitrine | plan #811 |
| `server/apps/` | Registre : manifeste, permissions, outils remis aux apps, routeur des apps | `server/prive/modules.js` |
| `server/sessions/` | Connexion, sessions, limiteurs, verrouillage, journal des connexions | `auth.js`, `prive/verrouillage.js`… |
| `server/coffre/` | Coffre, sauvegarde, export | `prive/coffre*.js`, `stockage/` |
| `server/reseau/` | Transport épinglé, destinations, annulation | `sources/commun.js`, `sources/annulation.js`, `prive/sources/destinations.js`, `http.js` |
| `server/widgets/` | Données des widgets, préchauffage, cadences | `prechauffage-widgets.js` |
| `server/recherche/` | Recherche ⌘K | `recherche-routes.js`, `recherche-contenus.js` |
| `server/notifications/` | Centre de notifications | `notifications.js`, `supervision/centre-notifications.js` |
| `web/public/socle.js` + `web/public/socle/` | Outils navigateur : `dom.js`, `connexion.js`, `fenetres.js`, `rafraichissement.js`, `cadences-sources.js`, `visualisation.js`, composants iPadOS | existant, regroupé |
| `web/public/accueil/` | Grille, dock, pages, édition | `main.js`, `affichage.js` |
| `web/public/widgets/` | Cadre, états, gabarits, widgets du système (horloge) | `widgets.js` éclaté |
| `web/public/styles/` | `style.css` découpé : jetons, cadre, accueil ; le reste part dans les apps | budget gzip inchangé |
| `web/admin/` | Réglages et éditeur découpés par rubrique | #880 |
| `modules/<id>/` | Tout ce qui est propre à une app | #884 |

Le plus gros déménagement est `server/prive/sources/` : les pilotes propres à une app rejoignent leur module, le transport et les destinations rejoignent `server/reseau/`.

### 5.8 Notation des propositions

Échelle : ● faible, ●● moyen, ●●● fort.

| Proposition | Mise en place | Gain par app | Quota IA économisé | Verdict |
|---|---|---|---|---|
| Test de garde unique `contrat-modules.test.js` | ● (une journée) | ●●● | ●●● | **Tout de suite** |
| Arborescence type + générateurs mis à jour | ● | ●●● | ●●● | **Tout de suite** |
| `npm run verifier` (extension de `selectionner-controles.mjs`) | ●● | ●●● | ●●● | **Tout de suite** |
| Police commune des recettes | ● | ●● | ●● (fin des allers-retours CI) | **Tout de suite** |
| Permissions dans le manifeste, outils remis selon elles | ●● | ●● | ●● | Lot 6 |
| Outils du socle en une porte (`socle.js`) | ●● | ●●● | ●●● | Lot 6 |
| Cadre et gabarits de widgets dessinés par le socle | ●●● | ●●● | ●●● | Lot 6, app pilote d'abord |
| Déménager les widgets et pilotes d'apps (#884) | ●●● | ●● | ●● | Lot 6, app par app |
| Budget de rafraîchissement généralisé | ●● | ●● | ● | Après #884 |
| Découpage du cœur (#811, #880) | ●●● | ● | ●● (fichiers plus courts à lire) | En continu, fichier par fichier |
| Shadow DOM, iframes, processus séparés, magasin | ●●● | ● | ● | **Refusé** |

## 6. Garder le portail simple à utiliser

« Pour le moment on est dans les clous, mais il y a parfois des choses qui deviennent compliquées. » Ce que font les concurrents simples et iOS :

- **Homepage** : cadence non réglable par l'utilisateur, quatre champs au plus par widget, lecture seule.
- **Heimdall** : une tuile, un formulaire de connexion avec « Essayer », rien d'autre.
- **Homarr** : options du widget dans une seule feuille, erreurs traduites en messages clairs.
- **iOS** : de bonnes valeurs par défaut, les réglages avancés repliés ou absents, **une seule façon de faire une chose**, un widget avec deux ou trois boutons au plus, le reste dans l'app.

### Règle proposée pour le contrat

- Une app apporte **au plus un écran de réglages**. Ses réglages avancés sont repliés sous « Avancé ».
- Chaque réglage a une **valeur par défaut** qui marche sans rien toucher.
- Un widget propose **au plus trois actions** ; le reste est dans l'app.
- Une chose ne se fait qu'**à un seul endroit** (pas de réglage en double dans le widget, l'app et les Réglages).
- La cadence n'est pas un réglage d'app : c'est le socle qui décide, l'utilisateur garde le seul réglage global existant.

### Liste de contrôle « simplicité », à cocher avant chaque nouvelle interface

1. Un inconnu comprend-il l'écran sans explication ?
2. Tout marche-t-il sans rien régler, avec les valeurs par défaut ?
3. Ce réglage existe-t-il déjà ailleurs ? Si oui, le retirer d'ici.
4. Le widget a-t-il trois actions au plus ?
5. Les options rares sont-elles repliées sous « Avancé » ?
6. L'écran utilise-t-il seulement des composants du socle, sans en redessiner un ?
7. L'onglet tient-il sur un écran de tablette et de bureau sans défiler ?

## 7. Reprise par n'importe quel agent

Objectif : Claude ou Codex peut reprendre à tout moment sans faire de bêtises, en lisant peu.

| Besoin | Ce qui existe | Ce qui manque |
|---|---|---|
| Point d'entrée court et unique | `AGENTS.md` (72 lignes, mais des paragraphes très denses qui mêlent manifeste, recherche, sécurité) ; `docs/travail-et-reprise.md` | Réduire `AGENTS.md` à une page de renvois et créer **une page de règles par sujet** : `docs/regles/apps.md`, `widgets.md`, `securite.md`, `style-ios.md`, `tests.md` |
| Tests qui bloquent seuls les erreurs classiques | Taille des fichiers, jetons du socle, imports navigateur, `verifier-publication.mjs` pour les données réelles, tests de routes privées | Le test de contrat (app qui touche le socle, couleur en dur **dans les apps**, route d'écriture d'app sans CSRF), réuni en un fichier avec des messages qui disent quoi faire |
| Une commande « vérifier ce que j'ai touché », identique sur Mac et Linux | `selectionner-controles.mjs`, `recettes-touchees.mjs`, `verifier-projet.mjs` | `npm run verifier` qui les réunit et explique son choix ; la police commune des recettes |
| Générateurs conformes dès le départ | `outils/nouveau/` (app, widget, source), testés par `test/generateurs.test.js` | Produire l'arborescence type, `permissions`, `sources`, `routes.mjs` et un widget fondé sur un gabarit |
| État du travail lisible sans contexte | Fiches GitHub, jalons, notes de passation | Une case « État et suite » tenue à jour en tête de chaque fiche ouverte ; un `README.md` court par app non triviale |

## 8. Ordre de réalisation

Du plus rentable au moins rentable, pour une personne et des agents au quota :

1. **Test de garde `contrat-modules.test.js`** avec listes d'exceptions figées. Il arrête la dérive dès aujourd'hui, avant tout déménagement.
2. **`npm run verifier` et police commune des recettes** (#885). Chaque modification d'app passe de 30 minutes à quelques minutes, et le Mac donne le même résultat que la CI.
3. **Arborescence type, générateurs mis à jour, `AGENTS.md` raccourci avec pages de règles.** Chaque nouvelle app part juste.
4. **Outils du socle en une porte** (`socle.js` et l'objet `outils` de `creerModule`), avec permissions : suppression des `id === '<app>'` du registre et de `proprietaireRoute`.
5. **Cadre et gabarits de widgets dessinés par le socle, puis une app pilote déménagée de bout en bout** : Actualités (widget, source, style, recherche).
6. **Déménagement des autres apps** (#884), un par commit, en commençant par celles dont les fichiers sont au plafond de taille.
7. **Découpage du cœur** (#811, #880) en parallèle, fichier par fichier, la carte des routes servant de filet.
8. **Budget de rafraîchissement généralisé**, une fois les sources rangées dans leurs apps. Fait : champ `sources` du manifeste, `outils.source`, `test/budget-rafraichissement.test.js` (règles dans [apps](../regles/apps.md)).

## 9. Ce qui reste incertain

- **Gabarits de widgets** : les widgets riches (Atelier 3D, Maison, Plex) tiendront-ils dans cinq gabarits ? Il faudra probablement garder le dessin libre pour quelques-uns, avec les composants du socle.
- **Coût réel du déménagement de `server/prive/sources/`** : certaines sources servent plusieurs apps (Maison et Énergie, Serveur et Freebox) ; il faudra décider pour chacune où elle vit, ou la déclarer en `dependances`.
- **Recherche publique** : le rôle public ne charge aucun `module.mjs`, donc un fournisseur de recherche public d'app ne peut pas vivre dans le module sans règle supplémentaire. À trancher dans #884.
- **`@scope` en CSS** pour limiter le style d'une app à son cadre : à vérifier dans Safari sur iPad et Modern Web Guidance avant de remplacer le préfixe de classe.
- **Le gain de temps des tests ciblés** est une estimation : il dépend de la part des tests réellement propres à une app, à mesurer quand la carte existera.
- Plusieurs faits des sources n'ont pas pu être relus à la source primaire (détail de `portlet.xml`, format des gadgets Google, fonctionnement complet de `BGTaskScheduler`). Ils ne changent aucune décision.

## 10. Sources

Consultées le 2026-12-09.

**Volet 1**

- Home Assistant : [manifeste](https://contributors.home-assistant.io/core/integrations/manifest/), [lecture des données](https://contributors.home-assistant.io/core/integrations/fetching-data/), [échelle de qualité](https://contributors.home-assistant.io/core/quality-scale/), [structure des fichiers](https://contributors.home-assistant.io/core/integrations/file-structure/), [hassfest en CI](https://github.com/home-assistant/actions)
- Homepage : [créer un widget](https://gethomepage.dev/widgets/authoring/getting-started/), [métadonnées](https://gethomepage.dev/widgets/authoring/metadata/), [relais](https://gethomepage.dev/widgets/authoring/proxies/)
- Homarr : [widgets et intégrations](https://homarr.dev/docs/advanced/development/widgets-and-integrations/), [définition d'un widget](https://github.com/homarr-labs/homarr/blob/dev/packages/widgets/src/definition.ts)
- Dashy : [widgets](https://github.com/Lissy93/dashy/blob/master/docs/widgets.md)
- Heimdall : [Creating Enhanced Apps](https://github.com/linuxserver/Heimdall-Apps/wiki/Creating-Enhanced-Apps)
- Nextcloud : [info.xml](https://docs.nextcloud.com/server/latest/developer_manual/app_development/info.html), [démarrage](https://docs.nextcloud.com/server/latest/developer_manual/app_development/bootstrap.html), [widgets de tableau de bord](https://docs.nextcloud.com/server/latest/developer_manual/digging_deeper/dashboard.html)
- FreshRSS : [extensions](https://freshrss.github.io/FreshRSS/en/developers/03_Backend/05_Extensions.html)
- Beszel : [variables d'environnement](https://beszel.dev/guide/environment-variables), [installation de l'agent](https://beszel.dev/guide/agent-installation), [gestion des systèmes](https://github.com/henrygd/beszel/blob/main/internal/hub/systems/system_manager.go)
- FileBrowser : [dépôt archivé](https://github.com/filebrowser/filebrowser)
- Grafana : [plugin.json](https://grafana.com/developers/plugin-tools/reference/plugin-json), [plugins serveur](https://grafana.com/developers/plugin-tools/key-concepts/backend-plugins/), [abandon du bac à sable](https://grafana.com/whats-next/2026-10-27-the-plugin-frontend-sandbox-is-now-deprecated-and-will-be-removed-in-grafana-v134/)

**Volet 2**

- Apple : [système de fichiers et bac à sable](https://developer.apple.com/library/archive/documentation/FileManagement/Conceptual/FileSystemProgrammingGuide/FileSystemOverview/FileSystemOverview.html), [Info.plist](https://developer.apple.com/documentation/bundleresources/information-property-list), [demande d'accès](https://developer.apple.com/documentation/uikit/requesting-access-to-protected-resources), [entitlements](https://developer.apple.com/documentation/bundleresources/entitlements), [App Groups](https://developer.apple.com/documentation/xcode/configuring-app-groups), [extensions](https://developer.apple.com/library/archive/documentation/General/Conceptual/ExtensibilityPG/ExtensionOverview.html), [garder un widget à jour](https://developer.apple.com/documentation/widgetkit/keeping-a-widget-up-to-date), [TimelineProvider](https://developer.apple.com/documentation/widgetkit/timelineprovider), [tailles](https://developer.apple.com/documentation/widgetkit/widgetfamily), [interactivité](https://developer.apple.com/documentation/widgetkit/adding-interactivity-to-widgets-and-live-activities), [App Intents](https://developer.apple.com/documentation/appintents), [CSSearchableItem](https://developer.apple.com/documentation/corespotlight/cssearchableitem), [matériaux](https://developer.apple.com/design/human-interface-guidelines/materials), [scenePhase](https://developer.apple.com/documentation/swiftui/scenephase), [BGTaskScheduler](https://developer.apple.com/documentation/backgroundtasks/bgtaskscheduler)
- Web : [custom elements](https://developer.mozilla.org/en-US/docs/Web/API/Web_components/Using_custom_elements), [Shadow DOM](https://developer.mozilla.org/en-US/docs/Web/API/Web_components/Using_shadow_DOM), [manifeste PWA](https://developer.mozilla.org/en-US/docs/Web/Progressive_web_apps/Manifest), [Permissions API](https://developer.mozilla.org/en-US/docs/Web/API/Permissions_API), [Permissions-Policy](https://developer.mozilla.org/en-US/docs/Web/HTTP/Reference/Headers/Permissions-Policy), [CSP](https://developer.mozilla.org/en-US/docs/Web/HTTP/Guides/CSP), [iframe](https://developer.mozilla.org/en-US/docs/Web/HTML/Reference/Elements/iframe), [import maps](https://developer.mozilla.org/en-US/docs/Web/HTML/Reference/Elements/script/type/importmap)
- Node : [modèle de permissions](https://nodejs.org/api/permissions.html), [`node:vm`](https://nodejs.org/api/vm.html)

**Volet 3**

- [CGI](https://en.wikipedia.org/wiki/Common_Gateway_Interface), [SSI](https://en.wikipedia.org/wiki/Server_Side_Includes)
- [iGoogle](https://en.wikipedia.org/wiki/IGoogle), [annonce de fermeture (ghacks)](https://www.ghacks.net/2012/07/03/google-to-retire-igoogle-on-november-1-2013/), [Universal Widget API](https://edutechwiki.unige.ch/en/Universal_Widget_API), [Netvibes](https://en.wikipedia.org/wiki/Netvibes)
- [JSR 286](https://jcp.org/en/jsr/detail?id=286), [JSR 168](https://en.wikipedia.org/wiki/JSR_168), [WSRP](https://en.wikipedia.org/wiki/Web_Services_for_Remote_Portlets), [refondre une application à portlets (TheServerSide)](https://theserverside.com/blog/Coffee-Talk-Java-News-Stories-and-Opinions/How-to-refactor-a-Java-portlet-application-for-a-cloud-native-future/)
- [Yahoo Pipes](https://en.wikipedia.org/wiki/Yahoo!_Pipes), [OpenSocial](https://en.wikipedia.org/wiki/OpenSocial)
- [Micro-frontends (martinfowler.com)](https://martinfowler.com/articles/micro-frontends.html), [micro-frontends.org](https://micro-frontends.org/), [single-spa](https://single-spa.js.org/docs/getting-started-overview/), [Module Federation](https://webpack.js.org/concepts/module-federation/)
- [Islands Architecture](https://jasonformat.com/islands-architecture/)
- [Homepage, widgets](https://gethomepage.dev/widgets/), [Home Assistant, cartes personnalisées](https://contributors.home-assistant.io/frontend/custom-ui/card/)
