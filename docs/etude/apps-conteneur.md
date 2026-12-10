# Apps et conteneur — étude de la fiche #906

**Décision proposée au propriétaire.** Au lot 9, vérifier toutes les apps avant leur utilisation et commencer les plafonds par les données dont le cœur maîtrise chaque écriture.
Au lot 11, essayer la veille de PlayStation en premier. Réserver le bac à sable à un pilote sur une app serveur simple.
Généraliser seulement après des refus vérifiés sous Linux et une mesure sur le serveur. Le déploiement garde une seule image et un seul conteneur.
L’installation d’une app consiste à activer du contenu déjà livré.

Étude du 10 décembre 2026 sur la révision `e541f929`, pendant les lots 7 et 8.
Le lot 6 a posé un contrat unique, des outils fournis selon les droits et un budget de rafraîchissement.
La fiche #906 demande en plus des limites imposées pendant l’exécution. Les fourchettes ci-dessous servent à dimensionner les essais.
Les seuls résultats déjà mesurés sont ceux du banc local.
[Contrat et permissions](architecture-modules.md#53-le-contrat-de-module-version-1) · [Budget de rafraîchissement](architecture-modules.md#55-le-budget-de-rafraîchissement)

## Image et méthode de mesure

- `Dockerfile:1-11` épingle l’index de Node 24 sur Alpine 3.24. Les configurations OCI **linux/amd64 et linux/arm64 de cet index indiquent toutes deux Node 24.23.0**.
  Vérification par lecture du champ `NODE_VERSION` de chaque configuration. Les options de la même version ont aussi été contrôlées avec le binaire officiel macOS.
  `package.json:7-14` exige Node ≥ 24. Node 22 sert de comparaison technique. Relever à nouveau la version à chaque changement d’index.
  [Distribution officielle 24.23.0](https://nodejs.org/dist/v24.23.0/)
- `Dockerfile:19-35,55-70,95-107` vérifie SQLite, sélectionne les apps et termine sous un compte sans privilèges.
  `compose.yaml:29-47` monte l’image en lecture seule et réserve le changement d’identité au démarrage.
  Le profil de l’enfant devra fonctionner sans pouvoir supplémentaire pour le portail et sans accès à la socket Docker.
- Banc local ARM64, données fictives. Pour Node, 20 démarrages frais par option, 20 allers-retours d’un message de 1 Kio par démarrage.
  Pour le hachage, 20 passages séquentiels sur le dépôt.
  Pour Python, 10 initialisations et fermetures de chaque lecteur, dépendances chargées, sans compte ni équipement connecté.
  Le système local diffère de Linux et son cache de fichiers est chaud.
- Recette à faire sur un serveur modeste avec l’image épinglée et un volume de test.
  Comparer l’image témoin et la candidate sur le même matériel, aux mêmes cadences, avec une seule variable changée.
  Prévoir un écran, trois écrans consultant la même source, puis aucun écran pendant 30 min. Refaire séparément pendant une impression simulée avec alertes.
- Mesurer la mémoire du conteneur (`memory.current`, pic et événements OOM du cgroup) et la PSS par processus, qui répartit les pages partagées.
  Pour un worker, mesurer la différence du processus hôte. Comparer avant lancement, en régime stable et 60 s après arrêt. La somme des RSS surestime souvent le gain.
  Mesurer le CPU utilisateur + système en ms par opération et en % d’un cœur au repos.
  Relever aussi appels sortants, E/S, processus vivants et latence au 95ᵉ percentile (p95).
- Pour les temps courts, au moins 30 essais par scénario et 100 réveils pour la veille. Distinguer cache chaud et premier démarrage sur une instance de recette froide.
  Ne pas purger les caches du serveur en service. Les critères ci-dessous portent sur le surcoût face au témoin.

## 1. Bac à sable du code serveur

### Point de départ

`server/prive/modules.js:10-42,97-128,131-177` valide le contrat 1, les droits, les routes et les sources.
Il ordonne les dépendances, exclut les apps désactivées et charge directement `module.mjs` dans le processus hôte. Le rôle public saute ce chargement.
Il peut néanmoins importer à la demande le `sources.mjs` d’une app publique.
Sur cette révision, le dépôt contient 17 apps natives dont 10 avec `module.mjs`, et deux distribuées dont une avec cette entrée. Deux natives ont aussi un `sources.mjs`.
Une app sans JavaScript serveur peut encore fournir un lecteur Python lancé par le cœur.

`server/socle.js:1-12` réexporte les fonctions communes.
`server/prive/outils-modules.js:43-89,111-151` confine le stockage de l’outil, filtre les clés du coffre et livre un transport épinglé selon les classes internet ou réseau local.
La racine logique autorisée pour les données d’une app est `DATA_DIR/modules/<id>/`, résolue par le cœur selon le rangement actif.
Certains droits donnent encore l’environnement, le dossier global ou la fonction de lancement de processus.
`server/prive/modules.js:56-72` lit les mentions réseau de la fiche comme des textes d’affichage. Il manque une liste exécutable de destinations précises.
`test/contrat-modules.test.js:246-256` empêche d’ajouter des exceptions d’import. Ces contrôles s’adressent à du code coopératif.

`server/routage.js:47-85` réserve les préfixes, limite la voie publique à la lecture, exige une vraie session déverrouillée pour la voie privée et vérifie méthode, origine exacte et `X-CSRF` avant toute écriture.
Le gestionnaire reçoit actuellement la requête et la réponse Node.
`server/application/assemblage.js:139-181,252-256` transmet aussi des services spécifiques et, pour le moteur Actualités, un accès au coffre.
Ce sont des interfaces à convertir avant de déplacer le code.

### Trois options dans la même image

| Option | Mémoire et CPU estimés sur le serveur | Protection obtenue et risque résiduel | Travail et compatibilité |
|---|---|---|---|
| A. Un worker par app serveur active | +10 à 30 Mio par worker vide, 15 à 100 ms CPU de lancement, moins de 1 % d’un cœur au repos souhaité | Boucle JavaScript séparée. Même processus et identité système, mémoire partageable. Les limites V8 portent sur le tas et excluent notamment certains tampons. Une app hostile peut épuiser le processus ou accéder aux ressources de son compte. | Moyen. Les messages remplacent déjà les objets HTTP et les fonctions. Intéressant pour un calcul lourd, insuffisant pour le point 1. |
| B. Un processus Node à la demande avec `--permission` | 30 à 70 Mio de RSS par enfant vide, 25 à 150 ms CPU de lancement, moins de 1 % au repos souhaité | Un plantage ordinaire de l’enfant reste local. Refus effectif de plusieurs API Node. Même identité système par défaut, pas de filtrage réseau par destination. Node considère le code lancé comme digne de confiance. | Moyen à élevé. Convient pour éprouver les échanges avec une app simple. Les permissions ne s’appliquent pas à un interpréteur Python lancé séparément. |
| C. Même enfant avec restrictions Linux avant chargement, et services fournis par le cœur | Même ordre de grandeur que B, prévoir 0 à 5 Mio de plus au lancement et 1 à 20 ms CPU pour le profil. Ajouter la PSS des aides réellement nécessaires. | Le noyau interdit les accès directs hors profil. L’app peut encore produire de fausses réponses, abuser des opérations autorisées ou épuiser un budget mal borné. Le cœur qui traite ses messages reste exposé aux erreurs de validation. | Élevé. Pilote sur une seule app, puis adaptation par famille. La disponibilité des mécanismes sur le noyau du serveur et dans le profil Docker conditionne la décision. |

**Ce que permet Node.** Le modèle est stable depuis 22.13.0.
En 22.24.0 comme en 24.23.0, les droits du processus couvrent notamment les lectures/écritures de fichiers, les processus enfants et les workers.
En 24.23.0, `--allow-fs-read` peut autoriser le code et son petit socle, `--allow-fs-write` une racine précise.
Réserver plutôt toute écriture de données au service de stockage du cœur. Laisser fermés les droits enfant, worker, extensions natives, inspecteur et WASI.
`--permission-audit` de 24.23.0 observe seulement. Ces versions n’offrent aucune liste de destinations réseau ni option `--allow-net`.
Les fichiers déjà ouverts et les liens demandent des protections système séparées.
[Permissions Node 22.24.0](https://nodejs.org/docs/v22.24.0/api/permissions.html) · [Permissions Node 24.23.0](https://nodejs.org/docs/v24.23.0/api/permissions.html) · [Options Node 24.23.0](https://nodejs.org/docs/v24.23.0/api/cli.html#--permission)

Un worker peut reprendre les options de lancement du parent, mais n’établit aucune séparation système entre les apps.
Un contexte `node:vm` partage le processus et sa documentation exclut l’exécution sûre de code non fiable. L’écarter sans prototype.
[Workers Node 24.23.0](https://nodejs.org/docs/v24.23.0/api/worker_threads.html#new-workerfilename-options) · [VM Node 24.23.0](https://nodejs.org/docs/v24.23.0/api/vm.html)

**Mesure locale.** Worker vide, +14,6 Mio de RSS médiane dans l’hôte, prêt en 13 ms p95, aller-retour en 0,040 ms p95.
Enfant Node vide sous `--permission`, 44,9 Mio de RSS médiane, prêt en 26 ms p95, aller-retour en 0,263 ms p95. Les temps de lancement sont des durées écoulées.
Les mesures ne comprennent ni app chargée, ni profil Linux, ni traitement d’une route HTTP.
Multiplier la RSS par toutes les apps installées donnerait une mauvaise prévision. Mesurer sur le serveur avec une puis deux apps actives.

### Choix, protections et recette du lot 11

1. **Retenir C comme seule candidate au bac à sable.** Faire démarrer à la demande un enfant par app avec du code serveur à exécuter.
   Les apps d’interface coûtent zéro processus. Inventorier aussi les imports indirects, `sources.mjs` et les lecteurs lancés depuis le cœur.
   Le rôle public garde un point d’entrée de sources en lecture seule, sans charger `module.mjs` même dans un enfant.
   L’isolation du serveur ne protège pas le JavaScript d’interface exécuté dans la page commune.
2. Essayer un lanceur de confiance qui restreint l’enfant avant son premier import.
   Autoriser en lecture uniquement le moteur, ses bibliothèques nécessaires, le code vérifié de l’app et le socle minimal.
   Tester Landlock pour les fichiers et seccomp pour interdire les ouvertures de sockets directes, les accès entre processus et les opérations hors profil.
   Le lanceur transmet un seul canal de communication préouvert et un environnement minimal. Il retire les groupes du proxy et du collecteur.
   Le profil de fichiers doit rester effectif même pour un enfant du même utilisateur que le cœur.
   Le profil système doit interdire l’accès aux autres processus, à leurs descripteurs et aux sockets de service.
   Inclure les sockets locales, le DNS, les signaux entre processus et les interfaces du noyau dans la qualification.
   Vérifier la compatibilité des threads internes de Node sur les deux architectures. Une capacité manquante ferme le pilote avant exécution.
   [Landlock, documentation du noyau](https://docs.kernel.org/userspace-api/landlock.html) · [Filtres seccomp](https://docs.kernel.org/userspace-api/seccomp_filter.html)
3. Décrire dans le manifeste une destination logique par service. Le cœur lie chaque opération aux méthodes et chemins autorisés pour ce service.
   Il associe l’ID au protocole, à l’origine et au port autorisés, y compris pour un équipement configuré localement.
   Il résout, valide et épingle l’adresse, vérifie TLS et refuse les redirections par défaut. Il ajoute le secret au dernier moment.
   L’enfant dispose seulement du canal vers le cœur. Le protocole refuse les URL libres et garde les valeurs brutes du coffre côté cœur.
   Adapter chaque lecteur Python avec ses propres droits ou le garder comme opération de confiance étroite du cœur, exécutable fixe, paramètres séparés et environnement limité.
   `server/prive/sources/destinations.js:65-97,111-145` fournit déjà l’essentiel du transport HTTP.
4. Le routeur autorise d’abord. Il envoie ensuite un message borné portant l’identité de l’app liée au canal, l’opération et les seules données utiles.
   L’enfant ne choisit jamais son identité, sa session ou ses permissions. Préserver les tickets de confirmation et leur lien à la session via une référence opaque.
   Révocation, verrouillage et déconnexion annulent les échanges associés. Un effet matériel déjà engagé conserve son suivi côté cœur.
   Réponses, en-têtes et journaux filtrés par le cœur. Borner débit, taille, durée, nombre de messages et mémoire, y compris hors tas V8.
   Tester un vrai flux avec contrôle de débit et annulation avant de migrer Musique, les transferts ou la caméra.
5. Commencer par la fiche de jeu Xbox sur données fictives.
   Son module délègue une lecture et sa route valide déjà la méthode et l’identifiant (`modules/xbox/module.mjs:1-6` et `server/prive/consoles-route.js:8-25`).
   Plafonner le pilote à deux enfants simultanés. À saturation, servir une donnée datée quand elle existe ou une indisponibilité temporaire.
   Après un plantage, fermer le canal, annuler les requêtes et conserver les autres apps. Au plus trois relances en dix minutes, avec délai croissant.
   Aucune réexécution automatique d’une commande à effet matériel.

**Refus et réussite.** Tester dossier voisin, coffre, environnement sensible, lien sortant, socket non autorisée, destination hors liste, message d’une autre app, commande non déclarée et réponse trop grande.
Tester séparément absence de session (401), verrouillage, mauvaise origine et jeton absent ou faux (403), et zéro message envoyé à l’enfant dans ces cas.
Un import témoin de `module.mjs` doit rester inexécuté en rôle public.
Exiger 100 % des refus, zéro fuite, zéro panne du cœur sur 100 arrêts forcés, au plus +64 Mio de PSS par app pilote, +2 ms p95 par petit aller-retour et +10 % de CPU sur 1 000 requêtes équivalentes.
Évaluer des limites CPU/mémoire par enfant si un sous-cgroup est déjà délégué. La limite globale du conteneur et le seul plafond de tas V8 ne réservent aucune mémoire au cœur. Tester sa disponibilité sous charge.
Si l’environnement ne permet pas de contenir cette charge, garder le pilote en recette.

**Retour arrière.** Arrêter l’admission, terminer les lectures et désactiver l’app pilote, puis revenir à l’image validée.
Ne jamais recharger automatiquement une app refusée dans le processus du cœur.
Sessions, origine, CSRF, coffre et suivi des alertes restent opérationnels dans le cœur pendant la bascule. L’Atelier migre en dernier.

## 2. Plafond de place par app

### Point de départ

`server/prive/outils-modules.js:13-49,61-106` borne chaque contenu à 32 Mio, contrôle les composants et utilise un fichier temporaire privé suivi d’un remplacement atomique.
On peut accumuler plusieurs fichiers de 32 Mio. `server/prive/catalogue-apps.js:16-45,158-164,274-280` mesure la taille **du code livré**.
Le plafond de 20 Mio et 2 000 fichiers de ce parcours protège l’inspection des paquets. Il ne régit aucune donnée utilisateur.

`server/chemins-donnees.js:31-61,103-123` connaît deux rangements.
Dans le rangement versionné, la racine générique des outils est dans les réglages, tandis que certaines bases, historiques et caches sont rangés séparément par app.
Par exemple, Actualités utilise SQLite directement (`modules/actualites/serveur/stockage.js:1-15`). Scanner seulement le dossier de l’outil oublierait des données.
Scanner tout le volume attribuerait à tort les données du cœur aux apps. #903 demande la place des données et un bouton « Vider le cache » qui conserve les réglages.

**Premier candidat mesurable.** Aucun des 19 manifestes de cette révision ne demande la permission `stockage`.
Ajouter un compteur au seul outil générique laisserait donc les producteurs actuels en dehors du plafond.
Pour le pilote, adapter le service qui enregistre les niveaux d’encre, qui remplace aujourd’hui directement son fichier et continue en mémoire en cas d’erreur (`server/prive/sources/ipp.js:137-150`).
Réutiliser la correspondance des anciens et nouveaux emplacements et vérifier que la place indiquée par #903 augmente puis diminue après un vidage explicite du cache.
Ce fichier contient aussi l’historique. « Vider le cache » doit conserver les relevés historiques, même si la place récupérée est faible.

### Deux options

| Option | Mémoire et CPU estimés sur le serveur | Protection obtenue et risque résiduel | Travail et compatibilité |
|---|---|---|---|
| A. Compteur et réservation par le service de stockage | Moins de 1 Mio permanent pour les compteurs d’un petit catalogue, 1 à 4 Mio pendant un inventaire borné. Quelques opérations de métadonnées par écriture, cible de 0,1 à 2 ms CPU en plus. Le recalcul initial croît avec le nombre d’entrées. | Refus avant écriture pour les producteurs qui passent tous par le service. Des écritures directes, notamment celles de SQLite ou d’un lecteur Python indépendant, lui échappent. Un relevé périodique seul détecte le dépassement trop tard. | Moyen. Réutilise les écritures atomiques et alimente #903. Compatible avec les volumes existants après inventaire de leurs producteurs. |
| B. Quota de projet du système de fichiers, par exemple XFS | Compteurs dans le noyau, surcoût de mémoire attendu inférieur à quelques Mio pour ce catalogue. Estimation de 0 à 5 % de CPU sur un lot d’écritures. Mesurer aussi la latence de synchronisation. | Le noyau refuse l’allocation, y compris de la part de SQLite ou Python, dans le projet couvert. La mesure porte sur des blocs. Les écritures dans un autre projet restent hors quota. | Élevé. Exige un volume compatible préparé côté hôte, des identifiants de projet et leur héritage. Plusieurs dossiers d’une app doivent partager le même projet. Aucune administration du volume depuis le portail. [Quotas de projet XFS](https://man7.org/linux/man-pages/man8/xfs_quota.8.html) |

**Choix.** Livrer A au lot 9 pour les apps dont toutes les écritures passent par le service. Afficher « Mesuré seulement » pour les autres.
B devient pertinent si le propriétaire veut un plafond opposable à tout programme et que le serveur le supporte déjà.
Tant qu’une écriture échappe à A, le critère de plafond strict de #906 reste ouvert pour cette app.

1. Un inventaire commun à #903 et au quota associe une app à ses racines réelles, dédupliquées, dans le rangement actif.
   Distinguer réglages, cache explicitement effaçable, historique et bases. Compter la taille logique des fichiers ordinaires, y compris journaux SQLite et temporaires.
   Refuser liens symboliques, fichiers à liens multiples, montages étrangers et entrées spéciales. Ne jamais suivre les volumes de médias de Fichiers.
   Signaler toute couverture partielle en privé. Conserver la taille du code dans un champ distinct.
2. Commencer en observation. Proposer 256 Mio par app couverte, réglables par app, avertissement à 80 %, réarmé sous 75 %.
   Un volume existant au-dessus de la proposition garde ses données et ses lectures. Montrer la taille réelle avant activation.
   Modifier le plafond et vider le cache passent par une vraie session, l’origine exacte et `X-CSRF`. Aucun effacement implicite.
3. Confier les écritures de chaque app à un service unique. Sérialiser réservation, écriture et mise à jour du compteur, y compris entre processus.
   Pour un remplacement atomique, réserver toute la taille du nouveau temporaire pendant que l’ancien existe.
   Confirmer après renommage, libérer sur erreur, et borner aussi les entrées vides et la profondeur. Si le pic ne tient pas, refuser avant de modifier l’original.
   Autoriser suppression et nettoyage explicite sous quota saturé. Un échec du volume entier peut encore survenir sous le plafond individuel.
4. Indexer au démarrage ou à la première écriture sous verrou, puis servir le compteur en mémoire à #903. Aucun parcours par requête.
   Recompter après arrêt brutal, restauration, changement de génération, écart ou écriture externe, avant toute nouvelle croissance.
   Ventiler les parcours par petits lots, un par volume. Une mesure incomplète interdit la croissance contrôlée, laisse la lecture et la libération possibles.
   Ne retirer que les temporaires appartenant au protocole et prouvés abandonnés. Conserver le dernier relevé daté pour l’affichage.
5. L’authentification, les sessions, le coffre et les notifications de sécurité ont leur propre stockage côté cœur. Garder une réserve de volume pour ce dernier.
   Si l’historique d’une app sature, refuser la nouvelle donnée avec un motif stable (par exemple HTTP 507) et prévenir dans l’interface privée.
   L’alerte d’impression en cours doit encore atteindre le Centre, même quand son archivage est impossible.

**Refus et réussite.** Vérifier au plafond exact puis à +1 octet, deux écritures concurrentes, un remplacement sans place pour le temporaire, disque plein, arrêt entre écriture et renommage, ancien volume hors quota, faux lien et effacement du cache sans toucher aux réglages.
Une app ne fixe jamais le plafond de sa voisine. Sur 1 000 écritures disputant les derniers octets, zéro dépassement accepté et zéro original perdu.
Un inventaire de 10 000 petits fichiers vise ≤ 2 s à chaud et ≤ 4 Mio de mémoire supplémentaire. Mesurer séparément le premier inventaire à froid.
Cible de +5 ms p95 par petite écriture, zéro parcours lors de 100 affichages successifs de #903.
Réconcilier après incident à l’octet près, puis vérifier une alerte unique au franchissement de 80 %.

**Retour arrière.** Remettre le quota applicatif en observation en conservant limites et compteurs.
Si un quota système a été essayé sur le volume de recette, relever sa limite côté hôte avant le retour d’image.
Vérifier lecture, nettoyage et reprise d’écriture sur une copie du volume. Cette opération ne déplace aucune donnée.

## 3. Suspension des apps inactives

### Qui a encore besoin du lecteur ?

- **Atelier 3D.** `modules/atelier3d/module.mjs:360-366,394-434` lance Python sur une socket locale, consulte les notifications toutes les 60 s tant que le lecteur est actif et lui laisse jusqu’à 28 s pour se fermer après usage de la caméra.
  Le Centre seul ne le démarre pas. `modules/atelier3d/module.mjs:828-858` associe aujourd’hui « suspendre » à l’arrêt de l’app entière, canal d’installation compris.
  `modules/atelier3d/serveur/alertes_thermiques.py:7-9,28-31` suit le préchauffage et l’impression. La fraîcheur d’un épisode dépend de mesures continues.
  `modules/atelier3d/materiel-client.mjs:152-166` lance aussi un préparateur ponctuel limité à 40 s.
- **PlayStation.** `server/prive/sources/playstation-psnawp.js:10-45,48-65` crée le lecteur à la première commande, conserve le processus et la file, puis l’arrête en cas de changement de jeton ou de délai dépassé (20 s).
  `modules/playstation/lecteur.py:78-95` réutilise le client entre lectures. Il manque une expiration après la dernière demande.
- **Apple TV.** `server/prive/sources/appletv-metadonnees.js:21-51` regroupe les demandes en vol, limite le processus à 9,5 s et garde le résultat 30 s.
  Il sort après la lecture. Ajouter une veille permanente n’apporterait aucun gain entre deux appels.
- **Cœur et écrans.** `web/public/rafraichissement.js:16-24,89-98,193-203` observe la visibilité et les abonnés.
  `web/public/cadences-sources.js:41-58` pose les planchers de 5 s local, 15 s maison, 5 min internet, avec justification des exceptions, recul après échec et relecture manuelle espacée de 5 s.
  `server/prive/outils-modules.js:125-136` limite à deux collectes concurrentes par app pour les sources déclarées.
  `server/application/cycle-vie.js:47-69` démarre aussi supervision, échéances et services de fond.
  `server/prive/catalogue-apps.js:357-371` suspend à la désactivation explicite. Fermer une fenêtre appelle une décision différente.

### Deux options

| Option | Mémoire et CPU estimés sur le serveur | Protection obtenue et risque résiduel | Travail et compatibilité |
|---|---|---|---|
| A. Arrêter après chaque lecture terminée | Libère environ 30 à 100 Mio de RSS entre lectures selon le lecteur. À chaque réveil, prévoir 0,15 à 1,5 s de CPU Python, en plus de la connexion distante. | Peu de mémoire résidente. Les relances répétées consomment du CPU et des appels au fournisseur. Une demande fabriquée peut entretenir ce coût. Les événements entre lectures sont perdus. | Faible pour une lecture autonome, déjà adapté à Apple TV. Incompatible avec le suivi continu de l’Atelier et pénalisant pour le client PlayStation. |
| B. Veille après 5 min sans consommateur, réveil partagé | Même gain après la grâce. Moins de 1 Mio pour le suivi des demandes, cible < 0,5 % d’un cœur au repos. Un seul coût de démarrage par série de demandes. | Préserve les travaux déclarés. Une app peut prétendre être occupée ou multiplier les demandes. Seul le cœur accorde un maintien, borne les demandes et constate leur fin. | Moyen pour PlayStation, élevé pour l’Atelier. Maintenir les sources, leur cache et l’état du portail en mémoire pendant l’arrêt de l’aide coûteuse. |

**Mesure locale.** En Python 3.13, le lecteur Atelier initialisé avec son application HTTP, sans ouvrir de socket ni contacter d’imprimante, occupait **60,9 Mio de RSS** en médiane (268 ms CPU d’initialisation).
Le lecteur PlayStation, bibliothèque 3.1.0 chargée et client distant remplacé par une doublure, occupait **47,0 Mio** (136 ms CPU). Chaque processus a ensuite quitté.
Ces valeurs chiffrent la mémoire résidente supprimée de la liste des processus.
Les pages partagées, le cache du noyau, la version de Python et les connexions réelles changent le gain net du conteneur.

**Choix.** Retenir B pour PlayStation. Laisser Apple TV terminer sa lecture.
Pour l’Atelier, garder la surveillance active jusqu’à preuve qu’un réveil fiable est possible pour une impression lancée depuis la machine, portail fermé.
Une simple minuterie de navigateur ne peut pas donner cette preuve.

1. Le cœur tient par lecteur le nombre de demandes en cours, les écrans et widgets visibles, les flux actifs et les motifs de fond autorisés.
   Un écran disparu expire même si le navigateur n’a pas envoyé sa fermeture.
   Renouvellement léger des présences (par exemple 30 s, expiration à 90 s), sans interrogation du fournisseur.
   Un second écran, une lecture en cours ou une notification attendue maintient le lecteur. Un abonné périmé ne garde jamais une session valide.
2. L’inactivité commence à zéro consommateur. Après 5 min, revérifier sous verrou, laisser finir la demande en vol, fermer proprement et attendre la fin effective.
   Une arrivée pendant l’arrêt rejoint un unique réveil. Utiliser un numéro de génération pour ignorer les réponses tardives.
   Au réveil, montrer immédiatement le dernier relevé avec son âge et fusionner les demandes.
   Conserver les limites fournisseur, le recul après échec et l’étalement des collectes jusque dans les redémarrages.
3. **Maintien obligatoire de l’Atelier** pendant préchauffage, impression, pause, alerte non livrée, commande en vol, envoi de fichier, installation et flux caméra utilisé.
   Un état inconnu ou périmé garde la veille interdite.
   Si les alertes sont activées et qu’une impression peut démarrer hors portail, garder le lecteur à l’écoute, y compris après redémarrage du portail, jusqu’à disposer d’un signal de réveil indépendant éprouvé.
   Persister le besoin de suivi côté cœur, réconcilier l’état au retour du lecteur et dédupliquer les événements. Aucun ordre matériel n’est rejoué.
4. Garder sessions, CSRF, coffre, supervision, collecte programmée indispensable, alertes et distribution des notifications actifs.
   La désactivation choisie par le propriétaire conserve sa sémantique.
   Les lectures qui n’ont plus d’abonné peuvent dormir sans arrêter un service dont une autre app dépend.

**Refus et réussite.** Deux écrans, fermeture du premier, requête longue, déconnexion sans fermeture, disparition du dernier écran, puis 10 demandes simultanées au réveil.
Vérifier que le lecteur reste actif pour chacun des motifs de maintien et que le réveil privé sans session échoue.
Sur 100 cycles, un seul relancement par rafale, zéro processus orphelin et zéro commande dupliquée.
Viser ≥ 20 Mio de mémoire nette récupérée par lecteur éligible sur le serveur et < 1 % d’un cœur au repos.
Avec un fournisseur fictif, viser un cache affiché en ≤ 250 ms p95 et un lecteur prêt en ≤ 2 s p95 pour PlayStation ou ≤ 3 s pour l’Atelier.
Chronométrer à part la première donnée fraîche avec le fournisseur réel.
Sur 100 événements simulés, zéro alerte perdue et livraison dans le cycle normal de 60 s + 5 s, y compris écran fermé et impression démarrée ailleurs.

**Retour arrière.** Couper la minuterie de veille par lecteur. Réveiller immédiatement celui qui porte un motif de suivi et relire son état.
Garder les alertes en attente et les identifiants de déduplication.
Si le seuil mémoire ou le délai de reprise échoue, conserver le comportement antérieur pour ce lecteur seul.

## 5. Vérification des apps au démarrage

### Ce que couvre déjà l’empreinte

`distribution/catalogue.json:1-15` contient version et SHA-256 de deux paquets optionnels.
`outils/empreintes-distribution.mjs:8-21` reconstruit ce fichier et signale tout écart, l’écriture étant explicite.
`server/prive/catalogue-apps.js:16-49,57-69` trie les chemins, hache chaque contenu, puis hache la liste chemin–empreinte.
Il refuse les liens symboliques et fichiers spéciaux et borne le parcours par paquet.

`server/application/assemblage.js:117-138` vérifie déjà les paquets distribués installés et compatibles avant leur ajout au registre privé.
Le rôle public ne charge aucun paquet distribué.
`server/prive/catalogue-apps.js:189-199,312-315,328-340` contrôle les paquets optionnels à l’installation et à l’activation.
Les apps natives n’ont pas d’empreinte de référence individuelle.
`server/statique.js:14-23` calcule une version courte pour les caches web, sans comparaison à une référence approuvée.

Le contrôle doit précéder les premiers consommateurs. `server/disposition.js:118-119` lit les manifestes dès son import.
Le démarrage dans `server/application/assemblage.js:96-100,137-138` parcourt les interfaces et relit les manifestes pour réserver les routes.
`server/prive/fichiers.js:1` réexporte directement du code d’app. Les lanceurs Apple TV et PlayStation connaissent également les chemins de leurs scripts.
Une vérification limitée à `creerModule` laisserait ces chemins en dehors du contrôle.

### Deux options

| Option | Mémoire et CPU estimés sur le serveur | Protection obtenue et risque résiduel | Travail et compatibilité |
|---|---|---|---|
| A. Hacher chaque app livrée une fois avant ouverture des écoutes | Prévoir 20 à 300 ms CPU pour quelques Mio. Cible +4 Mio de mémoire de travail avec lecture par blocs. Le premier accès sur disque froid peut dominer le coût. | Détecte le fichier modifié, ajouté ou absent, y compris dans une app dormante. Une référence et un vérificateur compromis ensemble restent indétectables par ce contrôle. | Moyen. Réutilise le format et l’ordre du hachage actuel. Générer la référence native pour chaque variante effective de l’image. |
| B. Vérifier la référence au démarrage, chaque contenu à son premier usage | Environ 1 à 10 ms CPU et moins de 1 Mio au démarrage pour le seul index. Même coût cumulé que A si tout est utilisé, avec une pause au premier accès. | Le contenu altéré reste sur disque sans diagnostic tant que l’app dort. Il faut intercepter chaque chemin d’accès, ressources et lecteurs compris. Une omission rétablit un accès non contrôlé. | Moyen à élevé malgré le démarrage rapide. Introduit des attentes dans les widgets publics et au réveil d’un lecteur. Ne satisfait pas la détection demandée au démarrage. |

**Mesure locale.** 19 dossiers de paquets, 375 fichiers ordinaires et environ 3,56 Mio dans le dépôt, tests inclus.
Avec le calcul actuel sous Node 24.23.0, 20 parcours à chaud donnent 9,7 ms de durée médiane, 12,4 ms p95 et 13,5 ms CPU p95.
Le contexte Docker exclut notamment les tests et les options de construction peuvent retirer certains modules.
Le premier démarrage Linux sur disque froid reste à mesurer.

### Choix et recette du lot 9

1. **Retenir A.** À la construction, vérifier que les paquets distribués correspondent au catalogue versionné.
   Calculer ensuite la référence native et l’inventaire attendu sur les fichiers effectivement livrés, après sélection des modules, exclusions et installations.
   `Dockerfile:4-11,28-36,55-65`, `.dockerignore:1-14` et `outils/selectionner-modules-image.sh:5-12` définissent ces différences.
   Inclure manifeste, sources, interface, widgets, Python et ressources du paquet. Vérifier la reproductibilité sur deux constructions identiques.
   Une absence prévue par la variante est normale.
2. Stocker l’index et le vérificateur **hors des deux arbres d’apps, dans l’image en lecture seule**, jamais dans le volume de données.
   Associer origine, ID, version, SHA-256, routes réservées et variante à la référence. Refuser doublons, origine ambiguë et format inconnu.
   Valider aussi les limites d’entrées, de profondeur et de taille. Un fichier spécial, un lien ou une erreur de lecture invalide le paquet.
   Lire en blocs pour borner la mémoire. L’intégrité du cœur et la provenance de l’image relèvent de la chaîne de livraison.
3. Avant de charger le graphe applicatif, lire uniquement la référence et comparer tous les paquets attendus, y compris natifs désactivés et optionnels non installés.
   Repérer également les répertoires ajoutés. Construire une liste validée commune à la disposition, au catalogue et aux chargeurs.
   Vérifier les octets en rôle public ne doit ni importer leurs modules, ni ouvrir le coffre, ni leur donner une route.
   Filtrer aussi l’accès aux scripts Python, fichiers statiques et imports indirects. Ne jamais récupérer les préfixes réservés dans un manifeste suspect.
4. En cas d’écart, exclure l’app et ses dépendants du registre, laisser les autres fonctionner et conserver les données intactes.
   Diagnostic privé à texte fixe avec le seul ID validé. Le test doit vérifier l’absence de chemin, de contenu et d’empreinte dans le journal.
   Pour un nom illisible, message générique sans interpolation. Ressources et routes réservées donnent 404.
   Pour un index global absent ou illisible, refuser tous les chargements d’apps et ne servir que le diagnostic minimal de confiance.
   Une app dite indispensable ne passe jamais outre le contrôle.
5. En production, garder le résultat en mémoire pour cette instance seulement sur un arbre immuable. Refuser un montage de code modifiable dans ce mode.
   Conserver les contrôles d’installation et de réactivation existants.
   Un cache basé uniquement sur la taille et la date ou un index recalculé au démarrage à partir du code courant perdrait la garantie recherchée.
   En développement, générer explicitement une référence locale pour la révision testée, signaler « intégrité de développement », puis la régénérer après modification voulue.
   L’image de production refuse ce mode même si la variable `DEV` est définie.

**Refus et réussite.** Altérer un octet sans changer taille ni date, retirer un manifeste, ajouter une ressource, substituer un lien, tronquer l’index, présenter un ID en double.
Croiser native/optionnelle, installée/dormante, rôle public/privé et variantes avec/sans lecteur.
Vérifier 100 % des exclusions attendues, zéro import ou ressource servie avant validation, zéro fuite au journal, autres apps saines accessibles, données toujours présentes.
Exiger deux références identiques à contenu identique et zéro faux rejet sur 30 démarrages par variante testée.
Sur le serveur, viser un surcoût jusqu’à la disponibilité HTTP ≤ 250 ms p95 à chaud et ≤ 1 s à froid, CPU ≤ 300 ms et mémoire supplémentaire ≤ 4 Mio sur le catalogue actuel.
En cas d’écart, profiler les E/S et les parcours redondants avant de changer la politique.

**Retour arrière.** En recette, restaurer l’image validée et son index assorti par digest.
Si une altération est confirmée, laisser l’app écartée jusqu’au remplacement par une image connue saine. Ne jamais « apprendre » l’empreinte observée pour redémarrer.
Refaire les contrôles avec le même volume avant reprise.

## Ordre de décision

| Livraison | Décision attendue pour passer à la suite |
|---|---|
| Lots 7–8, étude | Le propriétaire choisit les compromis de place, d’attente et de surveillance. Conserver les mesures locales comme témoins. |
| Lot 9, points 5 et 2 | Vérifier les deux variantes de base et les sélections d’apps, puis présenter la mesure #903 et activer les plafonds sur les apps couvertes. Garder deux retours arrière indépendants. |
| Lot 11, point 3 | Comparer PlayStation avec et sans veille. Étendre à l’Atelier uniquement après preuve de continuité des alertes et du réveil hors portail. |
| Lot 11, point 1 | Éprouver le profil Linux et la communication sur une app simple dans l’image de recette. Migrer ensuite par famille uniquement si le coût et tous les refus restent dans les seuils. |

## Questions pour le propriétaire

1. Une alerte à 80 % et une limite de départ d’un quart de gigaoctet environ par app vous conviennent-ils, avec une limite plus élevée pour les apps qui gardent beaucoup d’historique ?
2. Acceptez-vous jusqu’à deux secondes pour réveiller PlayStation après cinq minutes sans utilisation, si le dernier relevé s’affiche tout de suite ?
3. Quelles alertes, en plus de celles d’une impression, doivent vous parvenir quand tous les écrans sont fermés ?
4. Si le serveur ne peut pas isoler une app avec les protections prévues, préférez-vous continuer à utiliser la version actuelle du portail ou passer à la nouvelle avec cette app désactivée ?
