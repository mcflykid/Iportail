# Découpage de `server/index.js` — plan

## Intention

`server/index.js` compte 2 483 lignes au SHA `8a1254cd`. Il atteint le plafond de `test/taille-fichiers.test.js` (2 443 + 40 de marge). Il mélange la construction des services, deux routeurs, une quarantaine de familles de routes, le démarrage et l’arrêt. Toute nouvelle route y entre en conflit avec les autres branches.

Le propriétaire a validé le découpage le 2026-12-08. Ce document en est la phase 1 : un plan, sans code de production. La phase 2 ne démarre qu’avec le feu vert du pilote, après fusion des branches qui touchent ce fichier aujourd’hui.

Règles du chantier :

- **Comportement strictement identique.** Mêmes routes, mêmes statuts, mêmes en-têtes, même ordre des contrôles. Aucune garde n’est affaiblie, déplacée après une autre ou dupliquée en deux versions qui pourraient diverger.
- **Déplacer, ne pas réécrire.** Une étape déplace des blocs entiers. Les seules lignes nouvelles sont la signature de la fabrique, la déstructuration des dépendances et l’appel. Une simplification éventuelle fera l’objet d’une PR distincte, après le découpage.
- **Aucun fichier au-delà d’environ 600 lignes.**
- **Le plafond de `server/index.js` baisse à chaque étape** : la valeur de `EXCEPTIONS` dans `test/taille-fichiers.test.js` est ramenée à la nouvelle taille réelle, et n’est jamais relevée. Quand le fichier passe sous 1 000 lignes, son entrée est retirée (le second test du garde-fou l’exige).
- **L’ordre des contrôles de sécurité reste lisible en un seul endroit** : `server/admin/routeur.js` (étape 11).

## Cartographie (SHA `8a1254cd`)

| Lignes | Contenu |
|---|---|
| 1–112 | Imports, `versionImage`, `lireActivitesSupervision` (lecture SQLite en lecture seule), `pause`. |
| 113–230 | `creerApplication` : rôle (`public`, `prive`, `unique`, `tout`), coffre, catalogue des apps, registre des modules, contexte des modules. |
| 231–300 | Stockage, notifieur, alerte de connexion, compteur d’échecs rapprochés ; configuration d’accès : cookie Secure, `HOTES_ADMIN`, relais administratif, refus des modes sans mot de passe en production, `modeLocalPermis`, `accesLocalSansMotDePasse`, proxy de confiance, `installationSurHttps`, création de `auth`. |
| 301–448 | Services : météo, vigilance, mentions, médias, accès, Apple TV, Freebox Player, sources publiques et privées, actualités (paresseuses), préchauffages, icônes, boutique, caméras, HomeKit, échéances, découverte des conteneurs, suivi des services, Fichiers et partages, activité, supervision. |
| 448–492 | Vitrine (`lireDonneesVitrine`), inventaire réseau, annonces LAN, journal des connexions. |
| 495–574 | **Limiteurs et authentification** : repère d’appareil, `noterConnexion`, `noterVisite`, `limiteurConnexion`, `verrouConnexion`, `verrouCompte`, `limiteurGlobal`, plafond scrypt `surCalcul` (2 à la fois), `surCalculPartage` (1 à la fois), appareils de confiance signés. |
| 576–635 | Diagnostic des sources, page d’ancien lien, statiques (web, admin, fonds, assets). |
| 637–715 | **Liens de partage** (`servirPartage`) : GET/HEAD seulement, trois limiteurs (lien, adresse, total), cookie signé par lien. |
| 717–835 | **Routeur public** (`apiPublique`) : santé, modules, recherche publique, **projection publique** (`dispositionPublique` → `projectionPublique`), vitrine (revérifie le placement après lecture), mentions, météo, actualités, médias, widgets, images. |
| 837–869 | Aides des widgets : journalisation, « source en préparation » (503 + `Retry-After`), `servirSourceWidget`. |
| 871–931 | Aides d’administration : `memeOrigine`, `origineAdmin`, refus 423, suivi des réponses privées par session, coupure d’une session révoquée, `espaceDonnees`. |
| 933–1166 | **Porte du routeur privé** (`apiAdmin`) et routes servies avant la barrière, détaillées ci-dessous. |
| 1168–2061 | **Routes privées après la barrière**, détaillées ci-dessous. |
| 2064–2230 | **Routage commun** (`gestionnaire`) : hôtes et relais admin, routeur des modules, pages d’administration, statiques et API publique. |
| 2232–2328 | Création des écoutes, coupure de l’adresse HomeKit, préchauffage, **démarrage et arrêt** des services sur `listening` et `close`, `fermer()` ordonnée (~5 s). |
| 2330–2468 | **Démarrage direct** : ports, rangement du volume, reprises vers le coffre sous verrou exclusif, verrou du volume, écoute, `SIGTERM` et `SIGINT`, arrêt borné à 9 s. |
| 2470–2483 | Point d’entrée `node server/index.js`. |

### Ordre exact des contrôles du routeur privé (`apiAdmin`, l. 933–1166)

1. Adresse cliente et clé de compteur (IPv6 regroupée par /64). `ecriture` = méthode autre que GET et HEAD.
2. Soumission d’installation avec cookie Secure : HTTPS exigé (403), puis origine exacte (403).
3. Lecture de la session : passive pour les lectures privées et `/admin/api/etat`.
4. **Verrouiller ou déverrouiller la session** : POST seul (sinon 423 si la session est verrouillée, puis 405) ; 401 sans session ; 403 sans origine exacte ou sans `X-CSRF` égal ; une coupure du transport si la requête partage le transport d’une réponse à couper.
5. **Écriture du journal des connexions** : toujours refusée et consignée, avant tout contrôle d’origine (404 sans journal, 423 si la session est verrouillée, sinon 403).
6. **Verrou 423** pour toute session verrouillée, sauf trois exceptions : `GET /admin/api/etat`, `GET /admin/api/prive/notifications/non-lues` et `POST /admin/api/deconnexion`.
7. **Origine** pour toute écriture : **origine exacte** (`origineAdmin`) pour actualités sensibles, coffre, HomeKit, appairages, maintenance et découverte des conteneurs ; ailleurs, `memeOrigine`. Refus : 403.
8. `AUTH_DESACTIVEE=1` hors boucle locale : 403.
9. Calcul de `ouvert` (accès local sans mot de passe) et de **`sessionObligatoire`** : la liste des routes qui refusent l’accès local sans vraie session. `s` = vraie session, ou session d’essai si `ouvert` et la route n’est pas dans la liste.
10. Suivi de la réponse par la session (hors exceptions du verrou).
11. Routes **avant la barrière**, qui font leurs propres contrôles : reprise du mode local, `etat`, `prive/modules`, widgets privés et leurs images, recherche privée (vraie session), médias privés (vraie session), installation et confirmation (origine en production, limiteur `i:`), **connexion** (verrou progressif, plafond global, verrou du compte, scrypt borné), `prive/informations`.
12. **Barrière** : 401 sans `s`.
13. **`X-CSRF`** : 403 si l’écriture ne présente pas le jeton de la session.
14. Routes privées, dans l’ordre du fichier. Certaines ajoutent leurs propres gardes : vraie session (`sessionReelle`), origine exacte (sessions actives, `cloudflared`), mot de passe administrateur (coffre, HomeKit, clés), limiteurs, relecture de la session après une lecture lente.
15. `null` : la route est inconnue, le routage commun répond 404.

### Ordre des contrôles du routage commun (`gestionnaire`, l. 2069–2230)

1. Écoute admin : hôte hors de `HOTES_ADMIN` → 403 ; relais requis et pair non autorisé (sauf sonde locale `/health`) → 403.
2. URL invalide → 400 ; route d’un module absent → 404.
3. Ressources d’un module : GET/HEAD ; module privé seulement sur l’écoute admin, avec session ou accès local (sauf `sessionReelle`).
4. Écoute admin : voie publique d’un module (GET/HEAD) ; **routeur des modules** : 401 sans session, 423 si verrouillée, pour une écriture méthode dédiée et origine exacte (403), puis `X-CSRF` (403).
5. Hors `/admin/api/` : seules GET et HEAD (405).
6. `/admin/…` : `apiAdmin`, puis pages d’administration (installation, accueil, `admin/app/`).
7. Public : robots, accueil, manifeste, page de partage, ancien lien (410), statiques, icônes de la boutique (non publiées : session ou accès local), fonds, assets, puis `apiPublique`.
8. Erreur : 500 consignée (`requete_echec`), ou coupure si les en-têtes sont partis.

### Familles de routes privées

| Famille | Routes | Lignes |
|---|---|---|
| Contenus | `widget`, `widget-image`, `recherche`, `medias` (avant la barrière) ; `lecture`, `actualites` et sous-routes, `activite-tableaux`, `journal-activite` | 1017–1049, 1426–1453 |
| Connexion | `reprendre-local`, `etat`, `installer`, `installer/confirmer`, `connexion`, `deconnexion` | 999–1011, 1050–1140, 1365–1371 |
| Sécurité du compte | `securite/sessions`, `appareils-detectes`, `securite/nouveautes`, `journal-connexions`, `journal-acces`, `securite/mot-de-passe-requis`, `mot-de-passe` | 1168–1194, 1958–2032 |
| Accès et catalogue | `catalogue-apps`, `acces`, `coffre/*`, `acces/*/reveler`, `acces/*`, `ressources`, `disposition` (GET, PUT) | 1196–1218, 1859–1957, 1999–2002, 2033–2060 |
| Maison et appareils | `telecommande`, `service/appletv`, `avatar`, `activite`, `freebox/*`, `serveur/*`, `enedis`, `appareil/*`, `*/autoriser`, `hue/appairer`, `camera/*`, `lumieres/*`, `maison/*`, `scenes/*` | 1220–1260, 1454–1701 |
| Supervision et notifications | `informations`, `diagnostic`, `echeances`, `reseau`, `notifications/*`, maintenance, `services-supervises`, `supervision/*` | 1142–1163, 1262–1364, 1372–1424 |
| Fichiers | `fichiers/*` | 1702–1754 |
| Services et conteneurs | `boutique/*`, `sorties`, `service-riche/*`, `machines`, `suggestions-docker`, `decouverte-conteneurs`, `conteneurs-resume`, `conteneur/*`, `conteneurs`, `service/*` | 1755–1858 |

### Chevauchements à préserver

Une route qui correspond au chemin mais pas à la méthode « tombe » vers les blocs suivants, puis vers le 404 final. L’ordre ne compte donc qu’entre des blocs dont les chemins se recouvrent. Relevés :

- `GET /admin/api/prive/service/appletv` : la famille Maison répond si Companion est configuré, sinon la famille Services sert la source historique. **Maison avant Services.**
- `X-Source-Non-Configuree: docker` est posé avant les routes des conteneurs, même si aucune ne répond ensuite. Il reste en tête de la famille Services.
- `/admin/api/prive/actualites/<sous-route>` capte tout le préfixe avant `GET /admin/api/prive/actualites`.
- Caméras : `rtsp` (POST), `hls`, puis la route générique `camera(/<nom>)?(/flux)?` (GET). Ordre interne conservé.
- `deconnexion` reste **après** la barrière, `informations` et la connexion **avant**.

L’étape 0 vérifie ces cas par la carte des routes ; toute autre superposition découverte en phase 2 arrête l’étape.

## Architecture cible

```
server/index.js                       ~200  creerApplication (assemble, crée les écoutes) + point d’entrée
server/application/acces-local.js     ~90   modes essai et local, proxy, HTTPS, état « sans mot de passe » (lire/écrire)
server/application/assemblage.js      ~450  construction des services privés et publics
server/application/cycle-vie.js       ~110  démarrage et arrêt sur listening/close, fermer()
server/application/demarrage-direct.js ~150 ports, reprises vers le coffre, verrou du volume, signaux
server/routage.js                     ~190  porte d’entrée commune (hôtes, relais, modules, pages, statiques)
server/routes-commun.js               ~60   sentinelle NON_TRAITEE, aides des widgets (journal, préparation, sources)
server/publique/routes.js             ~140  API publique, projection publique
server/publique/partages.js           ~100  liens de partage et leurs limiteurs
server/publique/vitrine-donnees.js    ~45   lecture des données d’un widget en vitrine
server/admin/routeur.js               ~200  TOUTE la porte privée : contrôles 1 à 13 puis familles dans l’ordre
server/admin/reponses-privees.js      ~60   origine exacte, refus 423, suivi et coupure des réponses par session
server/admin/limiteurs.js             ~110  limiteurs, verrous progressifs, plafonds scrypt, appareils de confiance, repère
server/admin/routes-connexion.js      ~180
server/admin/routes-securite.js       ~130
server/admin/routes-acces.js          ~190
server/admin/routes-maison.js         ~330
server/admin/routes-supervision.js    ~260  avec lireDiagnosticSources, lireActivitesSupervision, espaceDonnees
server/admin/routes-fichiers.js       ~70
server/admin/routes-services.js       ~120
server/admin/routes-contenus.js       ~90
```

### Contrat d’une famille

```js
// server/admin/routes-fichiers.js
export function creerRoutesFichiers({ fichiers, partages, urlPubliquePartage, limiteurFichiers }) {
  return async function routesFichiers({ req, res, chemin, parametres, ip }) {
    const fichiersRoute = /^\/admin\/api\/prive\/fichiers\/(…)$/.exec(chemin);
    if (!fichiersRoute) return NON_TRAITEE;
    // … bloc déplacé tel quel …
  };
}
```

- La fabrique reçoit ses dépendances, une fois, à la création. La fonction rendue reçoit le contexte de la requête calculé par la porte : `req`, `res`, `chemin`, `parametres`, `ecriture`, `ip`, `ipComplete`, `sessionReelle`, `s`, `ouvert`, et les correspondances déjà calculées par la porte (`routeHomekit`, `actionCoffre`, `routeDecouverte`, `telecommande`, `lireAppleTv`, `suggestionsDocker`). Aucune famille ne recalcule une expression de la porte : deux copies pourraient diverger.
- Sans route reconnue, une famille rend la sentinelle `NON_TRAITEE` (un `Symbol` de `server/routes-commun.js`). `null` ne suffit pas : `repondreErreur` rend `undefined`, et des gestionnaires délégués (`cameras.hls`, `service.servir`, `repondreDecouverte`) ont leur propre valeur de retour. Le `return;` après un refus du plafond scrypt reste une réponse traitée.
- La porte appelle les familles **dans l’ordre du fichier actuel**. Après la barrière, une famille se place à la position de son premier bloc ; ses autres blocs avancent donc. C’est sans effet seulement si leurs chemins ne recouvrent aucun bloc sauté. La carte des routes le vérifie.
- **Un appel ne traverse jamais la barrière de session.** Trois familles ont des blocs des deux côtés : Connexion (`etat`, `reprendre-local`, installation et connexion avant ; `deconnexion` après), Supervision (`informations` avant ; le reste après) et Contenus (widgets, recherche et médias privés avant ; `lecture`, actualités et tableaux d’activité après). Chacune exporte deux fonctions, `avantBarriere` et `apresBarriere`, appelées à deux points distincts de la porte. Sans cette règle, `GET /admin/api/prive/lecture` passerait avant la barrière et serait servi sans session.
- **Imports de `server/prive/`.** Aujourd’hui, `server/index.js` importe statiquement six fichiers privés : `modules.js`, `catalogue-apps.js`, `journal-connexions.js`, `alertes-securite.js`, `verrouillage.js` et `decouverte-conteneurs.js`. Les autres fonctions privées sont chargées par `charger('./prive/…')`, seulement hors du rôle public. La règle devient la suivante :
  - la liste de ces six imports statiques est figée. Un import peut suivre son code vers le fichier qui l’utilise, par exemple `verrouillage.js` vers `server/admin/limiteurs.js` ou `decouverte-conteneurs.js` vers `routes-services.js`, mais l’ensemble des fichiers privés importés statiquement hors de `server/prive/` ne grandit jamais ;
  - `charger('…/prive/…')` n’apparaît que dans `server/index.js`, `server/application/assemblage.js` et `server/application/demarrage-direct.js`, derrière la même condition de rôle qu’aujourd’hui ;
  - les familles de routes, `server/publique/`, `server/routage.js` et `server/admin/routeur.js` reçoivent toute autre fonction privée par injection ;
  - aucun fichier hors de `modules/` n’importe un `module.mjs`.

### Pièges relevés

- **État partagé à garder unique** : `surCalcul` (2 calculs scrypt en tout, partagés par connexion, installation, mot de passe, HomeKit, coffre et clés) ; `limiteurConnexion` (espaces de clés `i:`, `k:`, `r:`, `m:`, `lumiere:`, `scene:`, `aidot-reessai:`) ; `limiteurBoutique` (boutique et `aidot:`) ; `verrouCompte` (connexion et journal des connexions) ; `reponsesPrivees`. Les instancier deux fois doublerait un plafond : ce serait une garde affaiblie. Ils naissent une seule fois dans `server/admin/limiteurs.js` et sont injectés.
- **État modifiable** : `ouvertPersistant` est écrit par `mot-de-passe-requis` et lu par `modeLocalPermis`. Il devient un objet `{ lire(), ecrire(actif) }` détenu par `acces-local.js`. Même traitement pour `requeteCoffreEnCours`, le cache `diagnosticSources`, `calculsEnCours` et `secretAppareils`, chacun dans le seul module qui l’utilise.
- **Références paresseuses** : `supervision`, `partages`, `activite` et `actualites` sont lus après leur création (fermetures, `let`, promesse paresseuse). On injecte des accesseurs (`() => supervision`) là où l’ordre de création l’exige, jamais la valeur figée.
- **Chemins relatifs** : `charger('./prive/…')` et `createRequire` dépendent du dossier du fichier. Un fichier déplacé dans `server/application/` écrit `../prive/…`.
- **Point d’entrée** : le test `process.argv[1] === fileURLToPath(import.meta.url)` reste dans `server/index.js` (lancé par l’image). `creerApplication` reste exporté par `server/index.js` avec la même signature et le même objet rendu (`test/serveur-fixture.mjs`).
- **Imports** : chaque étape ne retire que les imports devenus inutiles à `index.js`. Biome signale les autres.
- **Listes de la porte, une seule source de vérité** : les expressions « origine exacte » (contrôle 7), la liste `sessionObligatoire` (contrôle 9) et les exceptions au verrou (contrôle 6) **restent dans `apiAdmin`, dans `server/index.js`, de l’étape 1 à l’étape 10**. À l’étape 11, elles sont déplacées telles quelles vers `server/admin/routeur.js`, et seulement là. Aucune étape ne les copie dans une famille. Une famille reçoit les correspondances calculées par la porte (`routeHomekit`, `actionCoffre`, etc.) et ne les recalcule pas. `idMaintenance` reste importé de `server/supervision/routes-maintenance.js`, comme aujourd’hui.
- **`lireActivitesSupervision`** est défini dans `server/index.js` (l. 86–107) et non dans `server/prive/`. Il n’utilise que `node:sqlite` et `PAS` (`server/supervision/stockage.js`). Il est déplacé avec la famille Supervision, sans import privé ni injection.

## Étapes de la phase 2

Chaque étape est une branche partie d’`origin/main` à jour, une PR, un seul push. Les étapes sont **séquentielles** : toutes touchent `server/index.js`. Les estimations de taille sont indicatives.

| # | Étape | Fichiers créés | `index.js` après (≈) | Zone touchée par une branche en cours ? |
|---|---|---|---|---|
| 0 | **Filet de sécurité** : carte des routes, test d’ordre des contrôles, contrôle des imports. Aucun code de production. | `test/carte-routes.test.js`, `test/exemples/carte-routes.json` | 2 483 | non |
| 1 | Démarrage direct et reprises vers le coffre | `server/application/demarrage-direct.js` | 2 340 | non |
| 2 | Fichiers : liens de partage publics et routes privées | `server/publique/partages.js`, `server/admin/routes-fichiers.js` | 2 190 | non |
| 3 | Services et conteneurs | `server/admin/routes-services.js`, `server/routes-commun.js` | 2 080 | non |
| 4 | Accès, coffre, catalogue et disposition | `server/admin/routes-acces.js` | 1 940 | non |
| 5 | Sécurité du compte | `server/admin/routes-securite.js` | 1 830 | non |
| 6 | Connexion, installation et limiteurs | `server/admin/routes-connexion.js`, `server/admin/limiteurs.js` | 1 640 | non |
| 7 | Supervision et notifications | `server/admin/routes-supervision.js` | 1 390 | oui : SMART |
| 8 | Maison et appareils | `server/admin/routes-maison.js` | 1 060 | oui : HomeKit / go2rtc |
| 9 | Contenus privés | `server/admin/routes-contenus.js` | 960, retiré des exceptions | non |
| 10 | API publique et vitrine | `server/publique/routes.js`, `server/publique/vitrine-donnees.js` | 750 | oui : affiches du visiteur |
| 11 | **Portes** : routeur privé et routage commun | `server/admin/routeur.js`, `server/admin/reponses-privees.js`, `server/routage.js` | 400 | oui : HomeKit, SMART |
| 12 | Assemblage et cycle de vie | `server/application/assemblage.js`, `acces-local.js`, `cycle-vie.js` | ~200 | oui : HomeKit |

Ordre choisi : d’abord les zones qu’aucune branche ouverte ne modifie (0 à 6), puis celles des chantiers en cours, chacune après leur fusion. Les portes (11) viennent presque en dernier : elles reçoivent alors une liste de familles déjà nommées, et leur diff ne contient plus que les contrôles. L’assemblage (12) termine, car toutes les familles y puisent leurs dépendances.

### Détail des étapes

**0 — Filet de sécurité.** Trois tests, joués sur `main` avant toute étape :

- `test/carte-routes.test.js` démarre l’application de test (`test/serveur-fixture.mjs`) dans un dossier temporaire, avec des données fictives et sans réseau (appels HTTP simulés qui échouent). Il joue une table de requêtes et compare chaque résultat à `test/exemples/carte-routes.json` : statut, `Allow`, `Cache-Control`, `Retry-After`, `X-Source-Non-Configuree`, présence de `Set-Cookie`. Le corps n’est pas comparé. La table couvre :
  - chaque route publique et privée de la cartographie, plus un chemin voisin inconnu par famille ;
  - les méthodes GET, HEAD, POST, PUT, DELETE et PATCH ;
  - quatre états : sans session, vraie session, session verrouillée, accès local sans mot de passe (mode essai sur boucle locale) ;
  - pour les écritures : origine exacte et bon `X-CSRF`, origine étrangère, `X-CSRF` absent ;
  - les rôles `public`, `prive` et `tout`, sur les deux écoutes ;
  - les chevauchements listés plus haut.

  Les écritures envoient un corps vide ou invalide : elles ne modifient rien. Les routes qui ferment une session (déconnexion, révocation, verrou) reçoivent une session neuve à chaque appel. Les refus de connexion attendent 400 ms : la table n’en joue que quelques-uns. L’instantané se régénère uniquement par `--actualiser`, à l’étape 0 sur `main`. **En phase 2, toute différence arrête l’étape** : le comportement doit rester identique.
- `test/routeur-ordre.test.js` vérifie la priorité des contrôles. Une session verrouillée avec une mauvaise origine reçoit 423. Sans session, une mauvaise origine reçoit 403, et une bonne origine 401. Une vraie session avec la bonne origine et un mauvais `X-CSRF` reçoit 403. Ce test vérifie aussi le routeur des modules, l’hôte administratif refusé et le relais non autorisé.
- Un contrôle statique, dans le même fichier :
  - l’ensemble des chemins déclarés (`'/admin/api/…'`, `'/api/…'` et les expressions qui les reconnaissent dans `server/`) reste identique à l’instantané ;
  - la règle des imports de `server/prive/` (section « Contrat d’une famille ») est vérifiée sur tous les fichiers de `server/` hors de `server/prive/`, `server/application/` et `server/routage.js` compris. Le test compare l’ensemble des imports statiques privés à la liste figée des six fichiers. Il vérifie aussi que `charger('…/prive/…')` n’apparaît que dans les trois fichiers autorisés, et qu’aucun fichier n’importe un `module.mjs`.

  La table de la carte des routes contient en plus ces cas :
  - `GET /admin/api/prive/lecture` sans session, en mode essai local : la session d’essai est servie aujourd’hui par la source publique. La réponse doit rester la même, et la route ne doit jamais passer avant la barrière ;
  - `GET /admin/api/prive/lecture`, puis les autres routes des familles à deux appels, sans session et hors accès local : 401 ;
  - l’en-tête `X-Source-Non-Configuree: docker`. Il doit être présent sur `GET /admin/api/prive/conteneur/<inconnu>` et sur `GET /admin/api/prive/conteneurs`, même quand la route répond 404 ou 503. Il doit être absent sur un chemin Maison inconnu (par exemple `GET /admin/api/prive/maison/<inconnu>`) et sur `GET /admin/api/prive/service/appletv`. Il ne concerne que les chemins des conteneurs : il ne doit pas déborder quand la famille Maison passe avant la famille Services.

**1 — Démarrage direct.** Déplacer `demarrerDirectement` (l. 2330–2468) vers `server/application/demarrage-direct.js`. Les chemins `charger` deviennent `../stockage/…` et `../prive/…`. Le point d’entrée reste dans `index.js`. Tests ciblés : `demarrage-roles`, `migration-volume`, `diagnostic-installation`, `installation-propre`.

**2 — Fichiers.** Déplacer `servirPartage` et ses trois limiteurs, plus `surCalculPartage`, vers `server/publique/partages.js`, et le bloc `fichiers/*` avec `limiteurFichiers` vers `server/admin/routes-fichiers.js`. `noterVisite` est injecté. Tests ciblés : `partages-742`, `fichiers-securite`, `fichiers-734`, `fichiers-interface`.

**3 — Services et conteneurs.** Créer `server/routes-commun.js` (sentinelle et aides des widgets : `lireWidgetJournalise`, `signalerPreparationWidget`, `servirSourceWidget`). Déplacer l. 1755–1858 vers `routes-services.js`. L’en-tête `X-Source-Non-Configuree` reste en tête de famille. Tests ciblés : `conteneurs-routes`, `conteneurs-sante`, `docker-non-configure`, `decouverte-conteneurs`, `boutique`, `calendrier`.

**4 — Accès, coffre, catalogue et disposition.** `catalogue-apps`, accès, coffre, révélation, `ressources`, `disposition`. `requeteCoffreEnCours` vit dans la famille. Les contrôles propres (vraie session, origine exacte pour `cloudflared`, mot de passe pour une clé) sont déplacés tels quels. Tests ciblés : `acces-origine-coffre`, `coffre-portable`, `catalogue-apps`, `coffre-catalogue-apps`, `airvpn-coffre`, `corrections-acces`.

**5 — Sécurité du compte.** Sessions actives, nouveautés, journal des connexions, `journal-acces`, `mot-de-passe-requis`, `mot-de-passe`, `appareils-detectes`. `mot-de-passe-requis` reçoit l’objet d’état « sans mot de passe » (lire/écrire) au lieu de la variable. Tests ciblés : `sessions-actives`, `journal-connexions`, `journal-chaine-routes`, `mdp-requis`, `reglages-compte-securite`.

**6 — Connexion, installation et limiteurs.** Créer `server/admin/limiteurs.js`, qui regroupe les limiteurs, les verrous progressifs, `surCalcul`, les appareils de confiance et le repère, en une seule instance. Déplacer `etat`, `reprendre-local`, `installer`, `confirmer` et `connexion` (fonction `avantBarriere`), ainsi que `deconnexion` (fonction `apresBarriere`), vers `routes-connexion.js`. Le plafond global, le verrou du compte et la réservation de l’essai avant scrypt restent dans le même ordre. Tests ciblés : `verrouillage-echecs`, `auth2fa`, `installation-https`, `alerte-immediate`, `deconnexion-reglages`.

**7 — Supervision et notifications** (après fusion du chantier SMART). `informations` (fonction `avantBarriere`) et `espaceDonnees` ; dans `apresBarriere` : diagnostic, échéances, réseau, notifications, maintenance, services suivis et mesures, avec `lireDiagnosticSources` et `lireActivitesSupervision`. Tests ciblés : `centre-notifications`, `notifications`, `echeances`, `incidents-maintenance`, `centre-controle`, `bilans-139`.

**8 — Maison et appareils** (après fusion du chantier HomeKit / go2rtc). Télécommande, Apple TV, activité, avatar, Freebox, serveur, Enedis, appareils, autorisations, Hue, caméras, AiDot, lumières, scènes, maison, HomeKit. La famille est appelée **avant** Services (cas `service/appletv`). Tests ciblés : `homekit`, `camera-portail`, `cameras-multiples`, `appletv-http`, `aidot-reglages`, `freebox-hue-appairage`, `energie-maison`, `maison-104`.

**9 — Contenus privés.** Deux fonctions dans `routes-contenus.js` :
  - avant la barrière : widgets privés, recherche privée, médias privés ;
  - après la barrière : lecture, actualités, tableaux d’activité.

  `server/index.js` passe sous 1 000 lignes : son entrée est retirée de `EXCEPTIONS`. Tests ciblés : `medias`, `actualites-natives`, `actualites-publiques`, `selection-controles`.

**10 — API publique et vitrine** (après fusion du chantier des affiches du visiteur). `apiPublique`, `dispositionPublique` et `lireDonneesVitrine`. La vitrine garde sa double vérification du placement. Tests ciblés : `roles`, `disques-synology-public`, `apercu-visiteur`, `actualites-publiques`, `appstore-visiteur`.

**11 — Portes.** Vers `server/admin/routeur.js`, déplacer le préambule d’`apiAdmin` (contrôles 1 à 13) et la liste ordonnée des appels de familles. Le fichier commence par un commentaire qui reprend l’ordre des contrôles de ce document. `memeOrigine`, `origineAdmin`, le refus 423 et le suivi des réponses privées vont vers `reponses-privees.js`, et le `gestionnaire` vers `server/routage.js`. Les listes « origine exacte », « session obligatoire » et « exceptions au verrou » restent dans `routeur.js`, sous une forme strictement identique. Relecture renforcée : `security-review` en plus de la relecture habituelle. Tests ciblés : `verrou-session`, `ecran-verrouille`, `securite`, `prive`, `corrections-index`.

**12 — Assemblage et cycle de vie.** Répartir la construction (l. 113–635 restantes) entre `acces-local.js` (modes, proxy, HTTPS, état « sans mot de passe ») et `assemblage.js` (services). Déplacer l. 2240–2326 (écoutes, démarrage et arrêt des services, `fermer`) vers `cycle-vie.js`. `creerApplication` rend le même objet. Tests ciblés : `cache-fermeture`, `exercice-restauration`, `activation-rangement`.

## Vérification à chaque étape

Avant de toucher au code, puis après, sur la même machine :

```bash
node --test test/carte-routes.test.js test/routeur-ordre.test.js test/taille-fichiers.test.js
node --test <tests ciblés de l’étape>
sh /tmp/iportail-lourd.sh npm test
npm run lint
```

- **Diff de déplacement** : `git diff --color-moved=dimmed-zebra --color-moved-ws=allow-indentation-change origin/main` doit montrer des blocs déplacés. Toute ligne modifiée à l’intérieur d’un bloc est justifiée dans la PR : chemin relatif, accesseur paresseux ou sentinelle.
- **Gardes** : relire chaque `repondreErreur(res, 401|403|423|429)`, chaque `egalSansFuite`, `origineAdmin`, `sessionReelle`, `verifierMotDePasse`, `surCalcul` et `limiteur…` du bloc déplacé. Le même nombre doit se retrouver avant et après (`grep -c`, sur l’ensemble `server/index.js` + `server/admin/` + `server/publique/`).
- **Rôle public** : `test/roles.test.js` et `test/demarrage-roles.test.js` passent, et le contrôle statique des imports aussi.
- **Plafond** : la valeur de `server/index.js` dans `EXCEPTIONS` est abaissée à la taille réelle. Elle n’est jamais relevée.
- **Compte rendu de PR** : SHA testé, commandes, résultats, nombre de lignes avant/après. Aucune capture n’est nécessaire : aucune interface ne change. La recette de l’image de développement suit la fusion, comme d’habitude.

En cas d’échec de la carte des routes ou d’un test de sécurité, l’étape s’arrête. On ne corrige pas l’instantané : on cherche le changement de comportement.

## Hors périmètre

- Toute simplification du code des routes : PR distinctes, après la phase 2.
- Le découpage des autres fichiers en exception (`web/admin/editeur.js`, `web/public/widgets.js`…).
- Toute nouvelle route pendant la phase 2 : elle attend l’étape de sa famille, ou se pose directement dans le fichier de famille déjà créé.
