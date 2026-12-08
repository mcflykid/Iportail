# Recentrage : Iportail, portail de gestion de serveur

Date : 8 décembre 2026. Statut : **plan validé** le 8 décembre 2026, décisions en section 6 (phase 1, aucun code de production).

## Le principe validé

Iportail devient d’abord un **portail de gestion de serveur** : il donne le plus d’informations possible sur la machine, avec un visuel iOS. Le serveur géré est **la machine qui héberge Iportail** ; un NAS séparé (Synology) reste une intégration de stockage, hors du cœur.

- **Le cœur** est installé et actif par défaut : état du serveur, météo et horloge, conteneurs (lecture seule), services et pannes, disques et SMART, alertes et notifications, accueil et Réglages.
- **Tout le reste** devient une app optionnelle du catalogue. Ces apps sont désactivées sur une nouvelle installation. Une installation existante garde ses apps.
- **Les widgets système** (processeur, mémoire, température, réseau) deviennent les widgets vedettes. Les anciens refus « Réseau domestique », « Serveur » et « Températures des équipements » sont levés.
- **Les données fictives** ne s’affichent que dans un mode démo explicite.
- Un assistant de premier lancement viendra ensuite (hors de ce plan, voir la dernière étape).

Précision du propriétaire : « nous, on a un portail et on affiche les informations avec des widgets ; on a des apps pour les fonctions avancées de certains trucs ». Ce plan applique donc trois règles :

- **le portail, c’est l’accueil** : des widgets qui affichent l’information ;
- **une app n’existe que pour les fonctions avancées** ou le détail d’un domaine ;
- **une intégration peut n’avoir que des widgets**, sans app. Le format le permet déjà : `portail/` est facultatif dans un module (voir `AGENTS.md`).

Règle générale du propriétaire : « on cloisonne bien les infos entre les appareils ». **Chaque appareil ou service a ses propres données, dans son app et son widget** : Serveur hôte, Synology, Freebox, Apple TV, imprimante, consoles, Maison, AirVPN, etc. Détail et garde-fous dans la section « Cloisonner les appareils ».

## 1. Inventaire des modules

Le socle n’est pas un module. Il comprend l’accueil, la bibliothèque, Réglages, la sécurité, le coffre, la lecture Docker (`server/prive/sources/docker.js`, `server/prive/decouverte-conteneurs.js`), la supervision (`server/supervision/` : hôte, services, stockage, échéances, journal) et le centre de notifications (`server/notifications.js`, `server/supervision/centre-notifications.js`). Ces pièces sont toujours chargées.

Les modules sont les 17 dossiers de `modules/` et les 2 paquets de `distribution/`.

| Module | Portée | `indispensable` aujourd’hui | Proposition | Widgets du manifeste | Ce qui en dépend |
| --- | --- | --- | --- | --- | --- |
| `serveur` | privée | non | **cœur** | Serveur (mesures), Disques | Supervision du socle, recherche « Service », SMART (#753, en cours) |
| `notifications` | privée | non | **cœur** | — | Centre de notifications du socle, règles d’alerte |
| `appstore` | privée | non (ouvert sur un volume neuf, désactivable) | outil du portail, hors cœur | — | Seule porte d’entrée vers les apps optionnelles |
| `synology` | privée | non | optionnel (stockage séparé, décision 1) | Synology (disques, santé) | Sources `server/supervision/synology.js`, `sauvegardes-synology.js` ; compte DSM dans le coffre |
| `freebox` | privée | non | optionnel | Freebox (débit, appareils) | `server/supervision/freebox.js`, `inventaire-reseau.js`, widget `prive-stats-freebox` |
| `airvpn` | privée | non | optionnel (hors cœur, décision 6) | — | Gluetun, clé API ; mesure `vpn` des notifications |
| `actualites` | publique | **oui** | optionnel | Actualités (aperçu) | `server/actualites/`, `server/prive/actualites-coffre.js`, recherche « Article », page visiteur |
| `calendrier` | publique | **oui** | optionnel | Calendrier | Sources médias (`server/medias/`, Sonarr, Radarr) |
| `fichiers` | privée | **oui** | optionnel | — | `server/prive/fichiers.js`, `fichiers-coffre.js`, liens de partage (`web/public/partage.*`) |
| `meteo` | publique | **oui** | **cœur** (décision 2) | Météo, Vigilance | `server/meteo.js`, `server/supervision/vigilance.js`, page visiteur |
| `horloge` | publique | non | **cœur** (décision 2) | Horloge | Seul widget de `data/disposition.defaut.json` |
| `maison` | privée | non | optionnel | Énergie, Lumières | Enedis, lampes (`aidot.js`, `lampes.js`), widgets `prive-consommation`, `prive-lumieres`, `prive-activite` |
| `atelier3d` | privée | non | optionnel | Atelier 3D | Python embarqué, coffre (`coffre-compte-atelier3d.js`, `coffre-filaments.js`, `coffre-materiel-atelier3d.js`), statistiques d’impression |
| `musique` | publique | non | optionnel | — | `server/medias/plex.js`, jeton Plex dans le coffre |
| `appletv` | privée | non | optionnel (hors cœur, décision 6) | Apple TV | Python embarqué, télécommande (`web/public/telecommande.js`) |
| `playstation` | privée | non | optionnel | PlayStation | Python embarqué, avatars de démonstration |
| `xbox` | privée | non | optionnel | Xbox | Compte Xbox |
| `guide` (distribution) | privée | non | optionnel, non installé | — | Aucun |
| `hp` (distribution) | privée | non | optionnel, non installé sur un volume neuf (hors cœur, décision 6) | Imprimante HP | Source d’encre partagée (le widget survit au retrait de l’app) |

Remarques :

- Les widgets lisent des sources partagées. Désactiver une app retire son lien, pas forcément le widget de la galerie (`docs/catalogue-apps.md`, « Vocabulaire »). L’étape E4 vérifie et corrige ce point.
- Les services suivis (Sonarr, Radarr, qBittorrent, Tautulli…) sont des **services** du cœur, pas des apps : ils restent des cartes de supervision.

### Apps et widgets : ce qui respecte la règle, ce qui la contredit

Relecture de chaque app face à ses widgets (code des dossiers `portail/` et types de `server/disposition.js`).

**Apps justifiées (fonctions avancées ou détail).** Serveur (jauges, grappe RAID, disques un par un), Synology (baies, paquets), Freebox (Wi-Fi, DHCP, redirections, carte du réseau), Maison (scènes, commandes, énergie détaillée), Atelier 3D, Actualités (lecture des articles), Calendrier (vues Jour, Semaine, Mois), Horloge (fuseaux, minuteur), PlayStation et Xbox (trophées, jeux, amis), Notifications (historique, filtres, pause par source), Musique (écoute), Fichiers (explorateur, partage). App Store et Guide sont des outils du portail.

**Apps qui ne font que répéter leur widget.** Décision du propriétaire : « apple tv, imprimante, airvpn, pas dans le coeur ». Elles restent des **apps optionnelles du catalogue**, désactivées sur une installation neuve ; aucune n’est supprimée. Le constat ci-dessous reste une piste d’amélioration de leur contenu, sans lot prévu.

| App | Constat | Piste (sans lot) |
| --- | --- | --- |
| Apple TV | L’app est la vue générique `ouvrirSource` : mêmes données que le widget (`modules/appletv/portail/appletv.js`, 5 lignes). | Enrichir l’app (télécommande, historique) ou la laisser telle quelle. |
| Imprimante (`hp`) | État, encre et lien vers le tableau de bord de l’imprimante, comme le widget. | Idem. |
| Météo | L’app réutilise le détail `web/public/meteo-detail.js`, déjà ouvert depuis le widget. | Rangée dans le cœur (décision 2) ; l’app garde le détail des prévisions. |

**Intégrations sans app, avec widgets (conformes à la règle).** Conteneurs (widgets + fiche), services suivis (Sonarr, Radarr, qBittorrent, Tautulli, Plex, Kavita : widgets médias + fiche de service), caméra, statistiques `prive-stats-*`, Enedis (widget d’appareil, détail dans Maison).

**Widgets qui manquent alors que l’app existe.**

| App | Widget manquant | Remarque |
| --- | --- | --- |
| Notifications (**cœur**) | « Alertes en cours » : nombre d’alertes non lues et la plus récente | Aucun type de widget n’existe pour les alertes. Priorité, car les alertes font partie du cœur. |
| AirVPN | État du tunnel | Le widget VPN a été retiré le 24 novembre 2026 à la demande du propriétaire : pas recréé. AirVPN reste une app optionnelle, hors du cœur. |
| Musique | « En cours d’écoute » | Facultatif : le widget Plex « lectures » couvre déjà en partie. |
| Fichiers | Liens de partage actifs, espace libre du dossier | Facultatif, faible priorité. |

### Cloisonner les appareils

Consignes du propriétaire : « on cloisonne bien les infos entre les appareils » ; « le serveur c’est le serveur, et le nas synology c’est le nas synology ».

**Principe général.** Un appareil ou un service = une source, une app (si besoin) et ses widgets. Un widget ne lit que la source de son appareil et ne montre jamais de données d’un autre. Si l’intégration est désactivée, ses données n’apparaissent nulle part ailleurs.

**Garde-fous.**

1. **Chaque widget indique sa source.** Le registre des widgets déclare pour chaque type l’appareil lu (`hote`, `synology`, `freebox`, `appletv`, `hp`, `playstation`, `xbox`, `maison`, `airvpn`, service suivi…). L’interface l’affiche : nom de l’appareil dans le titre ou le sous-titre, icône de l’appareil, et la ligne « Source : … » dans l’infobulle ou le détail.
2. **Un test vérifie le cloisonnement.** Pour chaque type de widget, le test liste les routes et sources qu’il lit et échoue si une seule n’appartient pas à l’appareil déclaré. Un second test désactive chaque module à tour de rôle et vérifie qu’aucune réponse des autres ne contient ses données.
3. **Les widgets de comparaison** (températures de plusieurs appareils, liste de machines) sont les seules exceptions : ils déclarent explicitement plusieurs sources, nomment chaque série par son appareil et masquent celles des intégrations désactivées.

#### Cas le plus urgent : serveur et NAS

- **Serveur** = la machine qui héberge Iportail. C’est le cœur : app Serveur, widgets système, disques et SMART de cette machine.
- **Synology** = un NAS séparé. C’est l’app optionnelle Synology et ses propres widgets.
- Jamais de données mélangées entre les deux, jamais de libellé ambigu (« Disques », « Stockage », « Températures » sans dire de quelle machine).

Mélanges relevés dans le code actuel :

| Endroit | Mélange |
| --- | --- |
| `server/supervision/machines.js` (`MESURES`) et widget `prive-machines` | Serveur et Synology dans la même liste de « machines », même carte. |
| `server/sources/disques.js` et widget « Disques » | Une même source et un même widget servent la machine hôte (`nexus`, par défaut) ou le Synology selon un paramètre ; le manifeste de l’app Serveur annonce « Disques » sans préciser. |
| `modules/serveur/portail/serveur.js` | Le groupe « Disques » de l’app Serveur contient le bouton « Ouvrir le stockage Synology ». |
| `prive-stats-equipements` (« Températures des équipements ») | Serveur, Synology et Freebox sur une même courbe ; widget que l’étape E5 rétablit. |
| `server/prive/sources/serveurs.js` (`demoServeur('synology')`), `server/index.js` (`prive-serveur` avec `machine: 'synology'`) | Le Synology est traité comme une variante du « serveur ». |
| Identifiant interne `nexus` pour la machine hôte | Nom propre d’une installation dans le code (déjà suivi par #752) ; à remplacer par un identifiant neutre (`hote`) avec migration des dispositions et relevés. |

Règles pour le serveur et le NAS :

1. Le mot **Serveur** désigne uniquement la machine hôte ; le NAS s’appelle toujours **Synology** (ou « NAS Synology »).
2. Une source, un widget et une app par machine. Le widget « Disques » du cœur ne lit que la machine hôte ; le Synology a son widget « Disques Synology » dans son app.
3. Les widgets qui comparent plusieurs appareils (températures des équipements, machines) nomment chaque série par sa machine et n’apparaissent que si les intégrations concernées sont actives. Si le Synology est désactivé, aucune donnée Synology n’apparaît dans le cœur.
4. L’app Serveur ne renvoie pas vers le Synology ; un lien éventuel vit dans l’app Synology.
5. Un test de garde vérifie qu’aucune réponse du cœur ne contient de champ Synology quand le module Synology est désactivé.

## 2. « Désactivé par défaut » avec le catalogue existant

Le mécanisme existe déjà (#645, `lireEtatCatalogue` dans `server/prive/catalogue-apps.js`).

- **Nouvelle installation.** Le serveur la reconnaît quand aucun de ces fichiers n’existe : état du catalogue, disposition, authentification, appareils de confiance, mode local, supervision ; et quand le coffre ne contient pas de choix de catalogue. Il écrit alors dans `modules-catalogue.json` la liste `desactives` = tous les modules sauf `appstore` et sauf ceux marqués `indispensable`. Il note la migration `INITIALISATION_APPS` pour ne plus le refaire.
- **Installation existante.** Rien n’est écrit. Les apps déjà actives le restent, même si leur manifeste perd `indispensable`.
- **`MODULES_DESACTIVES`** reste prioritaire et l’emporte sur tout.
- **`indispensable: true`** interdit la désactivation dans le catalogue.

Le recentrage revient donc surtout à **changer les manifestes** :

- retirer `indispensable` de `actualites`, `calendrier`, `fichiers` ; le garder sur `meteo` ;
- ajouter `indispensable: true` à `serveur` et `notifications`. L’App Store garde son cas particulier : ouvert sur un volume neuf, mais désactivable ensuite (un test existant protège ce choix, et le rendre indispensable le réactiverait de force chez qui l’a retiré) ;
- ajouter `indispensable: true` à `horloge`. Météo et Horloge font partie du cœur : actives dès l’installation, non désactivables dans le catalogue (`MODULES_DESACTIVES` reste possible). Aucun nouveau champ de manifeste n’est nécessaire.

Effet sur une installation existante : les quatre apps restent actives, elles deviennent seulement désactivables. Serveur et Notifications, s’ils étaient désactivés, sont réactivés au prochain démarrage (la règle « indispensable » doit alors primer sur `desactives`, sauf `MODULES_DESACTIVES`). Le test `test/catalogue-apps.test.js` (liste des apps indispensables) est à mettre à jour.

Écarts à traiter :

1. Une installation qui n’a **que** `.env` et un coffre vide est vue comme neuve : c’est voulu.
2. La page visiteur dépend aujourd’hui de Météo, Horloge, Actualités et Calendrier. Avec Météo et Horloge dans le cœur, elle n’est pas vide sur une installation neuve. Il faut quand même un état vide clair si le serveur les coupe par `MODULES_DESACTIVES`.
3. **Un seul conteneur** (décision 4). Le mode recommandé et documenté devient `ROLE=unique` : accueil et administration sur la même écoute, catalogue respecté. `ROLE=tout` reste réservé aux essais locaux (deux écoutes) ; `ROLE=public`/`prive` séparés ne sont plus présentés comme une installation conseillée, et leur limite (le rôle public ne lit pas le catalogue) reste notée.

## 3. Le mode démo

### Où apparaissent les données fictives aujourd’hui

Il existe deux cas différents.

**A. Essai local seulement (correct).** `server/supervision/demo.js` (courbes processeur, mémoire, réseau, disques, températures, Freebox, équipements) n’est servi que si `essaiLocal(req)` : `DEV=1`, hors production, connexion depuis la boucle locale (`server/index.js`, autour de la route des mesures). Les machines (`lireMachines({ demonstration })`) suivent la même règle.

**B. Toute source non raccordée, même en production (à corriger).** Quand une source n’est pas configurée, le serveur renvoie des données inventées avec `demo: true` :

| Source | Fichier | Données fictives |
| --- | --- | --- |
| Conteneurs | `server/prive/sources/index.js` (`DEMO_CONTENEURS`), `docker.js` | Conteneurs « -demo » |
| Services (Freebox, qBittorrent, Tautulli, infrastructure…) | `server/prive/sources/index.js` (`DEMO_SERVICES`, `DEMO_TELECHARGEMENTS`, `DEMO_LECTURES`), `infrastructure.js`, `freebox.js` | Débits, téléchargements, lectures |
| Sonarr, Radarr, demandes | `server/prive/sources/services-riches.js` (`demoServiceRiche`) | « Série de démonstration », prénoms fictifs |
| Serveur, Synology, Freebox (cartes) | `server/prive/sources/serveurs.js` (`demoServeur`) | « Disque de démonstration » |
| Réseau | `server/prive/sources/reseau-natif.js` (`DEMO_RESEAU`) | « Serveur de démonstration » |
| Énergie | `server/prive/sources/enedis.js` (`demoEnedis`) | Une année de consommation |
| Lumières | `server/prive/sources/lumieres.js` (`DEMO_LUMIERES`) | Lampes fictives |
| Activité | `server/prive/sources/activite-tableaux.js` (`demoActivite`) | Tableaux fictifs |
| Actualités | `server/prive/sources/actualites.js`, `modules/actualites/serveur/publication.js` | « Journal d’exemple » (aussi en visiteur et dans la recherche) |
| Plex, Kavita, Sorties (visiteur) | `server/medias/index.js` (`DEMO`), `server/sources/index.js` | Lectures, sorties, disques — **traité par #802 (session visiteur-posters)** |
| Consoles, Apple TV | `server/prive/sources/index.js` (lignes PlayStation, Xbox, Apple TV), `avatars.js` | « Course de démonstration », avatars |
| Aperçus du catalogue | `server/prive/boutique.js` | Exemples pour les fiches |

Côté navigateur, le badge « Démonstration » existe dans `web/public/widgets.js`, `app-source.js` et plusieurs apps (`serveur`, `synology`, `maison`, `musique`, `calendrier`, `atelier3d`, consoles, `hp`). Seule la lecture Docker sait déjà dire « non configurée » : en-tête `X-Source-Non-Configuree: docker`, puis message et lien vers le guide (`web/public/dom.js`). La galerie (#685) traite déjà `demo: true` comme « non configurée ».

### Réserver les fictions à un mode démo explicite

- Un seul interrupteur côté serveur : **mode démo = essai local** (`DEV=1`, hors production, boucle locale), comme `server/supervision/demo.js` aujourd’hui. Aucun interrupteur dans Réglages (décision 3) ; le mode démo fait partie du mode développeur ci-dessous.
- Hors mode démo, une source non raccordée répond **`{ etat: 'non_configuree' }`** (ou 503 avec `X-Source-Non-Configuree: <source>`), sans aucune donnée inventée. On généralise ce que fait déjà Docker.
- Les fonctions `demo…` restent dans le code pour l’essai local, les aperçus de la galerie et les tests ; un test de garde vérifie qu’aucune réponse de production ne contient `demo: true`.
- Les notifications ignorent déjà les données de démonstration : rien à changer.

### Mode développeur caché (décision 3)

Idée du propriétaire : un mode caché qui apporte des outils à toute IA qui développe Iportail. Cadre proposé :

- **Qui y accède.** Uniquement quand `modeEssai` est vrai : `DEV=1`, image non signée production, rôle `prive` ou `tout`, requête venue de la boucle locale (même règle que `essaiLocal` dans `server/index.js`). Ailleurs, les routes répondent 404 et rien n’apparaît dans l’interface. Un test de garde le vérifie avec et sans session, et en rôle public.
- **Lecture seule par défaut.** Les outils lisent ; les rares écritures (bascule d’un état simulé) ne touchent qu’au navigateur ou à la mémoire du processus, jamais au volume ni au coffre.
- **Contenu, par ordre d’utilité pour un agent :**
  1. le **mode démo** : données fictives de toutes les sources, badge « Démonstration » visible ;
  2. un **simulateur d’états** : forcer un widget en « à configurer », « en panne », « en préparation », « démo » pour vérifier ses écrans sans matériel ;
  3. un **état JSON du portail** : modules chargés, état du catalogue, état de chaque source (`ok`, `demo`, `non_configuree`, panne), version et SHA, sans aucun secret ni adresse ;
  4. un **inventaire des widgets** : chaque type, ses tailles et ses états, pour les captures téléphone, tablette et bureau en clair et sombre ;
  5. un rappel des **générateurs** (`outils/nouveau/`) et des commandes de vérification (`npm run lint`, suite Node).
- **Entrée cachée.** Une adresse dédiée (par exemple `/admin/dev/`), sans icône ni entrée dans les menus ; la recherche ⌘K l’ignore.

### Ce qu’un widget affiche à la place

Un état vide honnête, sur le modèle du message Docker :

- titre du widget inchangé, une icône grise, une phrase courte : « Freebox non reliée », « Aucun conteneur lu », « Aucune actualité suivie » ;
- un lien d’action : « Configurer » (ouvre le bon panneau de Réglages ou l’app), ou « Voir le guide » ;
- en petit format, seulement l’icône et « À configurer » ;
- jamais de chiffres, de courbes ou de noms inventés ; jamais le mot « Démonstration » hors mode démo.

En mode démo, le badge « Démonstration » reste affiché partout, y compris en petit format.

## 4. Comparaison rapide

| | Homepage | Homarr | Dashy |
| --- | --- | --- | --- |
| Au premier lancement | Fichiers YAML d’exemple, une page presque vide | Assistant : compte administrateur, import, premier tableau vide | `conf.yml` d’exemple avec quelques liens |
| Widgets système | Bloc « resources » (CPU, mémoire, disque) dans `widgets.yaml` | Widgets « System » à ajouter en mode édition | Widgets à déclarer dans la configuration |
| Ajouter le reste | Déclarer un service et son widget dans le YAML, ou étiquettes Docker | Ajouter une intégration (adresse, clé) puis un widget, depuis l’interface | Éditer la configuration (fichier ou éditeur intégré) |
| Rien de configuré | Le widget affiche une erreur explicite | Le widget demande de choisir une intégration | L’élément est absent ou en erreur |
| Données d’exemple | Aucune donnée inventée | Aucune donnée inventée | Liens d’exemple, pas de mesures inventées |

Leçons pour Iportail :

- **Aucun des trois n’affiche de mesures inventées** en usage normal. Ils montrent une page vide ou une erreur claire.
- Tout est livré dans l’image ; « ajouter » veut dire **relier une source**, pas télécharger du code. C’est déjà le modèle de notre catalogue.
- Homarr est le plus proche de la cible (interface, assistant). Notre avantage : le cœur serveur est utile **sans rien configurer** (hôte, disques, mémoire lus localement).

## 5. Écarts et étapes (petites PR ordonnées)

Chaque étape est une PR, testée en local, poussée une fois. Les étapes 1 à 3 sont indépendantes ; 4 à 6 suivent.

| Étape | Contenu | Risque sur une installation existante |
| --- | --- | --- |
| **E1. Manifestes du cœur** | `indispensable` retiré de Actualités, Calendrier, Fichiers ; gardé sur Météo ; ajouté à Serveur, Notifications et Horloge. « Indispensable » prime sur `desactives` au démarrage. Tests catalogue et retrait par `MODULES_DESACTIVES` mis à jour. | Les apps actives le restent. **Une app du cœur (Serveur, Notifications, Météo, Horloge) désactivée auparavant est réactivée au prochain démarrage** : voulu, car le cœur ne doit pas manquer ; seul `MODULES_DESACTIVES` peut encore la couper. |
| **E2. Fin des fictions en production** | Sources : `non_configuree` hors essai local, source par source (Docker sert de modèle). Test de garde « aucun `demo: true` hors essai local ». S’aligne sur #802 (Plex, Kavita, Sorties). | Les widgets non reliés passent de « faux chiffres » à « À configurer » |
| **E3. État vide commun** | Composant partagé « À configurer » (texte, lien, petit format), branché sur tous les widgets et les apps ; libellés relus pour un débutant. | Visuel seulement |
| **E4. Galerie selon les intégrations actives** | La galerie propose les widgets d’une intégration active, qu’elle ait une app ou non ; ceux d’une intégration désactivée ne sont plus proposés, ceux déjà posés restent (règle actuelle). Les widgets système sont mis en tête comme vedettes. | Aucun retrait de widget posé |
| **E5. Widgets vedettes** | **Après E10 seulement** (cloisonnement) : `prive-stats-equipements` mélange aujourd’hui Serveur, Synology et Freebox et ne revient qu’une fois chaque série rattachée à son appareil. Levée des refus : `prive-reseau`, `prive-serveur`, `prive-stats-equipements` ne sont plus supprimés à la lecture de la disposition (`server/disposition.js`) et reviennent dans la galerie. Disposition par défaut d’une nouvelle installation : CPU, mémoire, température, réseau, disques, conteneurs (au lieu de la seule horloge). | Aucun : la disposition existante n’est pas modifiée |
| **E5b. Widget « Alertes en cours »** | Nouveau widget du cœur pour l’app Notifications (non lues, plus récente, lien vers l’app). | Aucun |
| **E6. Un seul conteneur et page visiteur** | `ROLE=unique` présenté comme l’installation conseillée (`docs/installation.md`, exemples Compose) ; état vide clair de la page visiteur si aucun module public n’est actif. | Aucun : les variables existantes restent acceptées |
| **E7. Documentation** | `docs/catalogue-apps.md`, `docs/installation.md`, README : le cœur, les apps optionnelles, le mode démo. | — |
| **E10. Cloisonnement des appareils** | Déclaration de la source de chaque type de widget, affichage « Source : … », tests de cloisonnement (sources lues, module désactivé). Premier cas traité : serveur et NAS, sources, widgets et libellés séparés ; `prive-machines` et « Disques » limités à la machine hôte ; widget « Disques Synology » dans l’app Synology ; lien Synology retiré de l’app Serveur ; test de garde « aucune donnée Synology dans le cœur si le module est désactivé ». Le renommage `nexus` → `hote` suit #752. | Les widgets « Disques » réglés sur le Synology deviennent « Disques Synology » par migration de la disposition |
| **E9. Mode développeur caché** | Routes et page réservées à `modeEssai` en boucle locale, refus testés ; simulateur d’états et état JSON. Le mode démo de E2 s’y rattache. | Aucun : absent en production |
| **E8. Assistant de premier lancement** | Plus tard, sur un plan à part : compte, lecture Docker, choix des apps, première disposition. | — |

Hors plan : mémoire « Widgets refusés » à mettre à jour côté pilote (levée des refus).

### Livraisons

Les étapes sont regroupées en lots livrables (une branche, une PR, un push chacun), dans cet ordre :

| Lot | Étapes | Dépend de | Pourquoi dans cet ordre |
| --- | --- | --- | --- |
| **L1. Cœur par défaut** | E1 | — | Petit, sans risque pour l’installation existante ; fixe ce qu’une installation neuve contient. **À lancer en premier.** |
| **L1b. Cloisonnement des appareils** | E10 | L1 | Pose les garde-fous (source déclarée, tests) et corrige le mélange serveur / NAS avant les widgets vedettes (L4) ; les autres appareils suivent dans le même lot si le test révèle des écarts, sinon dans un lot à part. |
| **L2. Plus de fausses données** | E2 + E3 | L1 conseillé, #802 fusionnée | Le plus visible pour un débutant : chaque widget dit vrai ou dit quoi configurer. |
| **L3. Mode développeur** | E9 | L2 | Reprend les fictions retirées de la production dans un cadre réservé au poste de dev. |
| **L4. Accueil serveur** | E4 + E5 + E5b | L1, L1b | Galerie par intégration, widgets vedettes, levée des refus, widget « Alertes en cours », disposition par défaut. |
| **L5. Un conteneur et visiteur** | E6 + E7 | L1 | Documentation et état vide visiteur. |
| **L6. Assistant** | E8 | L1 à L5 | Plan séparé. |

## 6. Décisions du propriétaire (8 décembre 2026)

1. **Synology hors du cœur.** Le cœur est la machine qui héberge Iportail ; le NAS Synology est un stockage séparé, intégration optionnelle. Les deux ne partagent ni données ni libellés (section « Cloisonner les appareils »).
2. **Météo et Horloge dans le cœur** (« meteo dans le coeur ») : actives dès l’installation, non désactivables dans le catalogue.
3. **Mode démo réservé aux essais**, rangé dans un **mode développeur caché** pour le poste de dev en boucle locale, avec des outils pour les agents.
4. **Un seul conteneur : `ROLE=unique`**, confirmé par le propriétaire (« Oui, comme conseillé »). La documentation le présente comme le mode recommandé ; les variables existantes (`ROLE=tout`, `prive`, `public`) restent acceptées. Aucun changement de déploiement dans ce plan : l’instance réelle n’est pas modifiée.
5. **Pas de bouton « Revenir au cœur seulement ».**

6. **Apple TV, Imprimante et AirVPN hors du cœur** : apps optionnelles du catalogue, désactivées sur une installation neuve, non supprimées.

Toutes les décisions sont prises.

### Premier lot : L1, cœur par défaut

Taille estimée : petite, environ 100 à 200 lignes modifiées, dont la moitié en tests. Aucun nouveau champ de manifeste.

| Fichier | Changement |
| --- | --- |
| `modules/{actualites,calendrier,fichiers}/manifest.json` | Retrait de `indispensable` |
| `modules/{serveur,notifications,horloge}/manifest.json` | Ajout de `indispensable: true` (Météo l’a déjà) |
| `server/prive/catalogue-apps.js` | « Indispensable » prime sur `desactives` au démarrage (sauf `MODULES_DESACTIVES`) ; l’App Store garde son cas particulier (ouvert sur un volume neuf, désactivable) |
| `test/catalogue-apps.test.js` | Nouvelle liste des apps indispensables ; volume neuf (cœur + Météo + Horloge actifs) ; volume existant inchangé ; Serveur désactivé réactivé ; `MODULES_DESACTIVES` toujours prioritaire |
| `test/dissociation-atelier3d.test.js`, `test/migration-hp.test.js`, `test/coffre-catalogue-apps.test.js` | Ajustés si leurs attentes reposent sur l’ancienne liste |
| `docs/catalogue-apps.md` | Liste du cœur et priorité de « indispensable » |

Risque à surveiller : des tests qui démarrent sur un volume neuf et supposent Actualités, Calendrier ou Fichiers actifs. La suite Node complète dira lesquels ; on les corrige en activant explicitement le module dans le test.
