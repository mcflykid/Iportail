# Installer Iportail

## Installer une image publiée

Il faut Docker Engine et Docker Compose 2.24.4 ou plus récent, sans compte ni identifiant du projet. Le plus simple est de suivre le [README](../README.md#installation-pas-à-pas) : téléchargez `compose.yaml` dans un dossier dédié, puis lancez :

```sh
docker compose up -d
docker compose exec -u 1000 portail node outils/diagnostic-installation.mjs unique
```

Ce fichier démarre un seul conteneur (volume de données, port local 8081, [lecture de Docker](#lecture-de-docker) comprise), sans variable à renseigner. Chaque version publiée joint le même `compose.yaml`, épinglé par digest, et les fichiers des options avancées :

| Fichier | Rôle |
| --- | --- |
| `compose.yaml` | Le conteneur Iportail, lecture de Docker comprise. Image épinglée par digest. Ne le modifiez pas. |
| `iportail.env.exemple` | Modèle du fichier `.env` : une variable par option avancée. |
| `compose.domaine.yaml` | Option [domaine HTTPS](#installer-avec-un-domaine-https). |
| `compose.reseau-media.yaml` | Option [réseau Docker existant](#réinstaller-avec-un-réseau-média-existant). |
| `compose.supervision-hote.yaml` | Option [mesures de l’hôte Linux](#lire-les-mesures-de-lhôte-linux). |
| `compose.smart.yaml` | Option [santé SMART des disques](#lire-la-santé-smart-des-disques). |
| `compose.fichiers.yaml` | Option [dossier partagé de Fichiers](#raccorder-le-dossier-de-lapp-fichiers). |
| `compose.homekit.yaml` | Option [caméras dans Apple Maison](apple-maison.md#réseau-macvlan) : adresse propre sur le réseau de la maison (macvlan). |

Pour tout télécharger d’un coup depuis la dernière version stable (remplacez `latest/download` par `download/vX.Y.Z` pour une version précise) :

```sh
for f in compose.yaml compose.domaine.yaml compose.reseau-media.yaml compose.supervision-hote.yaml compose.smart.yaml compose.fichiers.yaml compose.homekit.yaml iportail.env.exemple; do curl -fsSLO "https://github.com/mcflykid/Iportail/releases/latest/download/$f"; done
cp iportail.env.exemple .env
```

### Activer une option

Chaque option avancée s’active en renseignant sa variable dans `.env`, puis en relançant `docker compose up -d`. La dernière ligne de `.env`, `COMPOSE_FILE`, ajoute alors le fichier complémentaire de l’option. Elle doit rester après les variables des options. Plusieurs options peuvent être actives ensemble. Pour en retirer une, videz sa variable et relancez. `docker compose config --quiet` vérifie la combinaison avant le démarrage.

| Option | Variable dans `.env` |
| --- | --- |
| Domaine HTTPS | `IPORTAIL_DOMAINE` : nom DNS seul, par exemple `portail.example.test`. |
| Réseau Docker existant | `IPORTAIL_RESEAU_MEDIA` : nom du réseau. |
| Mesures de l’hôte Linux | `IPORTAIL_MESURES_HOTE=1`. |
| Santé SMART des disques | `IPORTAIL_SMART=1`, puis vos disques dans `compose.smart.yaml`. Voir [Lire la santé SMART des disques](#lire-la-santé-smart-des-disques). |
| Dossier partagé de Fichiers | `IPORTAIL_DOSSIER_FICHIERS` : chemin absolu d’un dossier existant. |
| Socket-proxy existant | `IPORTAIL_DOCKER_AMONT` : adresse du proxy, par exemple `tcp://socket-proxy:2375`, et `IPORTAIL_DOCKER_RESEAU` : son réseau. Voir [Brancher Iportail sur un socket-proxy existant](#brancher-iportail-sur-un-socket-proxy-existant-installations-de-type-deployrr). |

Sans `.env`, ajoutez les fichiers en ligne de commande, par exemple `docker compose -f compose.yaml -f compose.domaine.yaml up -d`, et répétez les mêmes `-f` à chaque commande Compose.

Pour mettre à jour, remplacez `compose.yaml` (et les fichiers d’options utilisés) par ceux de la nouvelle version, dans le même dossier, et conservez votre `.env`. Si votre `.env` vient d’une version antérieure à la 0.2.42, ajoutez-lui les lignes du nouveau modèle qui lui manquent, en particulier `COMPOSE_PATH_SEPARATOR` et `COMPOSE_FILE` en fin de fichier. Les options activées autrefois en retirant un préfixe dans `compose.yaml` passent par ces variables : `IPORTAIL_DOMAINE` et `IPORTAIL_RESEAU_MEDIA` gardent leur nom, `IPORTAIL_MESURES_HOTE=1` remplace `# HOTE `, et l’ancien `# DOCKER ` n’a plus d’équivalent : la lecture de Docker est comprise dans le conteneur. Si votre ancien Compose avait un service `proxy-docker`, `docker compose up -d --remove-orphans` le retire. `DOCKER_SOCKET_GID` n’est plus lu et peut rester.

Ouvrez l’administration sur `http://localhost:8081/admin/`, puis [terminez l’assistant et activez le second facteur](#saisir-le-code-et-activer-la-double-authentification). Pour apporter vos accès et réglages depuis une autre installation, [importez votre coffre](#réinstaller-depuis-un-export-du-coffre).

Avec `COOKIE_SECURE=1`, l’assistant exige HTTPS. Ouvrez `/admin/` sur l’[adresse HTTPS de votre profil](#profil-https-avec-caddy). Sur HTTP, Iportail affiche le prérequis et le lien du profil HTTPS fourni. Avec un proxy personnalisé, vérifiez l’adresse du proxy autorisé et la transmission du protocole HTTPS.

Pour faire un essai à côté d’une installation existante, utilisez un autre dossier ou un autre nom de projet et renseignez un port disponible via `PORTAIL_PORT_ADMIN`. Ouvrez une instance via `localhost` et l’autre via `127.0.0.1` pour séparer leurs sessions. Le navigateur partage les cookies entre les ports d’un même hôte. Gardez le même dossier et le même projet lors des mises à jour de cette instance pour retrouver son volume.

### Réinstaller avec un réseau média existant

Pour joindre un réseau Docker existant, indiquez son nom dans `.env` :

```dotenv
IPORTAIL_RESEAU_MEDIA=reseau-media
```

Le réseau doit déjà exister. Cette option conserve le réseau par défaut et ajoute le réseau indiqué. Appliquez la configuration avec ces commandes :

```sh
docker compose config --quiet
docker compose up -d
```

Depuis un clone du dépôt, [`deploiement/developpement/image.yaml`](../deploiement/developpement/image.yaml) démarre une autre image, privée ou locale : renseignez `IPORTAIL_IMAGE` et ajoutez `-f compose.yaml -f deploiement/developpement/image.yaml` aux commandes Compose.

Pour autoriser des origines d’intégration sur cette instance (le [guide pas à pas](debutant.md#donner-ladresse-dun-service) l’explique avec des exemples), créez un fichier facultatif `iportail.env` à côté du Compose. Par exemple, `QBITTORRENT_URL_ORIGINES=https://qbittorrent.example.test` autorise cette adresse. Importez ensuite les accès dans le coffre. Gardez ce fichier dans le dossier privé de l’installation.

### Installer avec un domaine HTTPS

Renseignez `IPORTAIL_DOMAINE=portail.example.test` dans le fichier `.env`, avec votre nom DNS complet et sans schéma ni port. Le nom doit pointer vers le serveur Docker et les ports TCP 80 et 443 doivent être disponibles et accessibles pour que Caddy obtienne et renouvelle le certificat public. Utilisez Docker Compose 2.24.4 ou plus récent et Docker Engine 28 ou plus récent avec la publication de ports standard, afin de réserver le port opérateur à la boucle locale. [Documentation Docker sur la publication des ports](https://docs.docker.com/engine/network/port-publishing/).

```sh
docker compose config --quiet
docker compose up -d
```

Sur l’ordinateur qui exécute Docker, ouvrez `https://localhost:8443/admin/`. Le canal opérateur est publié sur la boucle locale et utilise l’autorité locale de Caddy. Importez son certificat public dans le magasin de confiance du navigateur de l’opérateur. Il se trouve dans le conteneur `proxy` à `/data/caddy/pki/authorities/local/root.crt`. Récupérez le code dans le journal avec `docker compose logs portail` (voir [Créer le compte](#créer-le-compte)), puis confirmez le second facteur dans l’assistant.

Dès la confirmation, visitez votre domaine HTTPS et connectez-vous depuis **Réglages** et la carte **Visiteur**. L’accueil reste accessible sans compte aux autres visiteurs. Le proxy vérifie la session avant de servir l’interface d’administration sur le domaine et réserve l’assistant et ses actions au canal opérateur, y compris si le volume est réinitialisé.

| Symptôme | Vérification |
| --- | --- |
| Compose indique `Renseigner le nom DNS HTTPS dans .env` | Ajoutez la variable `IPORTAIL_DOMAINE` dans le dossier de l’installation. |
| Le service `proxy` s’arrête avec un message sur le nom DNS | Retirez le schéma, le port ou le chemin de `IPORTAIL_DOMAINE`. |
| Le navigateur refuse le certificat du domaine | Vérifiez le DNS et l’accès aux ports 80 et 443, puis consultez les journaux de `proxy`. Pour le nom local `localhost:8443`, vérifiez la confiance dans l’autorité locale. |
| `GET /admin/api/etat` sur le domaine répond `403` ou `502` | Un `403` invite à vérifier le `Host` et le pair du proxy vus par Iportail. Un `502` invite à vérifier que `portail` écoute et reste joignable sur le réseau de transit. |
| `/admin/` sur le domaine répond `401` | Ouvrez d’abord l’accueil `/` et connectez-vous. Sur un volume vierge, utilisez l’URL opérateur en HTTPS. |

## Démarrer sur cet ordinateur

Préparez Docker avec la commande `docker compose` et une copie du dépôt. Depuis la racine du dépôt, lancez la construction et le service local. Le second fichier remplace l’image publiée par une image construite depuis le clone.

```sh
docker compose -f compose.yaml -f deploiement/developpement/construction.yaml up --build -d
docker compose ps
```

Ouvrez [l’accueil local](http://127.0.0.1:8081/) puis [l’assistant d’administration](http://127.0.0.1:8081/admin/). Le port d’exemple est lié à la boucle locale. Le réseau local et Internet ne peuvent pas s’y connecter directement.

### Vérifier l’installation avant de se connecter

Depuis le poste qui exécute le service, lancez le diagnostic dans le conteneur après son démarrage.

```sh
docker compose exec -u 1000 portail node outils/diagnostic-installation.mjs unique
```

Le diagnostic contrôle l’accès au volume, la disponibilité sur boucle locale et le rôle effectivement servi. Le résultat indique quoi vérifier en cas d’échec. La commande renvoie 0 si tous les contrôles réussissent, 1 si un contrôle échoue et 2 si l’usage est incorrect. Elle ne modifie pas le volume. Depuis un lancement Node local, exécutez la même commande sans `docker compose exec portail`, avec le même environnement que le serveur.

Pour le profil HTTPS, utilisez `docker compose -f deploiement/https/compose.yaml exec -u 1000 portail node outils/diagnostic-installation.mjs prive`. Pour une installation séparée, lancez le diagnostic dans chaque service avec son rôle attendu. En rôle `public`, l’accès au volume est contrôlé en lecture et la sonde utilise le port public. Le rôle d’essai `tout` contrôle les deux écoutes. Le diagnostic local ne valide pas l’accès au portail depuis un autre appareil.

### Consulter les journaux du conteneur

Utilisez les mêmes options `-f` et le même projet Compose qu’au lancement du service.

```sh
docker compose logs --tail=100 portail
docker compose logs --since=15m --follow portail
```

Iportail écrit une ligne lisible par événement : date et heure UTC au format ISO 8601 (identiques au champ `date` du format JSON), niveau, étape entre crochets, message en français, puis les champs utiles au format `clé=valeur`. L’identifiant `id=` termine la ligne. Le niveau est coloré : `AVERTISSEMENT` en jaune, `ERREUR` en rouge, et les lignes `DETAIL` sont grisées. Les secrets, adresses et piles d’erreur n’apparaissent jamais.

```text
2026-12-08T09:00:00Z INFO          [demarrage] Démarrage d’Iportail.  version=0.2.46 role=unique id=demarrage
2026-12-08T09:00:01Z INFO          [ecoute] Portail + administration disponibles.  id=admin_disponible
2026-12-08T09:05:12Z AVERTISSEMENT [integration] Vérifiez la configuration et l’état du service.  integration=synology id=widget_indisponible
```

Les couleurs se coupent avec `IPORTAIL_LOG_COULEUR=0` ou `NO_COLOR=1`, utile si le journal est envoyé vers un fichier.

Pour un outil de collecte, `IPORTAIL_LOG_FORMAT=json` écrit à la place un objet JSON par ligne, sans couleur. Chaque objet contient `date` (UTC au format ISO 8601), `niveau`, `id`, `version`, `role`, `phase`, `message` et, selon l’événement, `integration` et `details`. Le journal de sécurité consultable dans Réglages garde son propre historique.

| Niveau | Flux | Usage |
| --- | --- | --- |
| `INFO` | `stdout` | Étapes et changements d’état. |
| `DETAIL` | `stdout` | Étapes supplémentaires, avec `IPORTAIL_LOG_DETAIL=1`. |
| `AVERTISSEMENT` | `stderr` | Fonctionnement dégradé ou opération refusée. |
| `ERREUR` | `stderr` | Démarrage interrompu. |

| Identifiant | Que vérifier |
| --- | --- |
| `demarrage`, `ecoute_attendue`, `public_disponible`, `admin_disponible`, `arret_termine` | Suivez la progression de la mise en service puis la fermeture des écoutes. |
| `proxy_configuration_refusee`, `proxy_requete_refusee` | Vérifiez les pairs et hôtes admis, le cookie Secure et la double authentification. |
| `volume_inaccessible`, `volume_preparation_requise` | Vérifiez le montage, les droits et le verrou. Terminez la préparation du rangement v1 si elle est requise. |
| `migration_verification`, `migration_application`, `migration_terminee` | Suivez le contrôle et l’application des reprises locales. |
| `migration_degradee`, `migration_bloquee`, `coffre_indisponible` | Vérifiez le volume, la clé d’origine et l’intégrité du coffre. Conservez une copie avant toute récupération. |
| `coffre_verification`, `coffre_application`, `coffre_import_applique`, `coffre_conflit`, `coffre_operation_refusee` | Suivez les étapes de l’import et consultez le résultat dans Coffre et transfert. |
| `widget_dns`, `widget_reseau`, `widget_delai` | Vérifiez la résolution, le port, la connectivité et le temps de réponse depuis le conteneur. |
| `widget_hote_injoignable` | L’hôte du service ne répond pas depuis le conteneur. Un service publié sur la machine d’Iportail n’est plus joignable par son adresse locale quand le réseau HomeKit (macvlan) est actif : visez son conteneur (`http://nom:port`) et autorisez cette origine dans `*_URL_ORIGINES`. |
| `widget_tls_expire`, `widget_tls_refuse`, `widget_acces_refuse` | Vérifiez l’horloge, le certificat ou les droits de l’intégration. |
| `mqtt_materiel_absent`, `mqtt_materiel_invalide` | Vérifiez le matériel client dans Atelier 3D ou le montage des fichiers MQTT. |
| `mqtt_tls_expire`, `mqtt_tls_pas_encore_valide`, `mqtt_tls_chaine`, `mqtt_tls_nom`, `mqtt_tls_refuse` | Vérifiez selon la cause les dates du certificat, l’horloge, les intermédiaires, l’autorité de confiance ou le nom certifié du broker. |
| `mqtt_broker_refuse` | Vérifiez l’association du compte et les accès de l’Atelier. |
| `mqtt_telemetrie_perdue`, `mqtt_connexion_retablie` | Vérifiez que l’imprimante est en ligne et que les rapports reprennent après le réabonnement. |
| `mqtt_sonde_envoyee`, `mqtt_premier_message`, `mqtt_premier_releve`, `mqtt_aucun_message`, `mqtt_messages_ecartes`, `mqtt_messages_non_reconnus`, `mqtt_abonnement_partiel`, `mqtt_sonde_refusee` | Bilan de réception 90 s après l’abonnement. Après une demande d’état envoyée, `mqtt_aucun_message` signale une réception coupée (sujets, droits du broker ou client remplacé) ; `mqtt_messages_ecartes` ou `mqtt_messages_non_reconnus` signalent des rapports reçus mais anciens, illisibles ou d’un format inconnu. |
| `camera_injoignable`, `camera_sans_image`, `camera_ouverture_impossible`, `camera_interrompue`, `camera_indisponible` | Le direct de la caméra de l’imprimante a échoué dans le navigateur. Vérifiez que l’imprimante est en ligne et qu’aucune autre session caméra du compte n’est ouverte. |
| `journal_<domaine>` (`journal_admin`, `journal_catalogue`, `journal_fichiers`, `journal_supervision`…) | Messages d’Iportail par domaine : connexions, catalogue d’apps, fichiers, supervision, coffre. `AVERTISSEMENT` quand le message signale un échec ou propose une vérification. |
| `journal_limite` | Plus de 120 messages en une minute : le surplus est compté dans `details.ignores`. Cherchez la cause répétée juste avant. |
| `erreur_inattendue` | Le portail s’est arrêté sur une erreur non prévue et Docker le relance. `details` donne le type et les codes. Relancez avec `IPORTAIL_LOG_DETAIL=1` pour obtenir aussi les messages expurgés de l’erreur et de ses causes (`details.messages`) et les lignes de code concernées (`details.pile`), puis joignez ces lignes au ticket. |
| `docker_proxy_indisponible` | Vérifiez le montage de la socket Docker et les droits du dossier de la socket filtrée (`/run/iportail-docker`). |
| `docker_lecture_sans_root` | Le conteneur tourne sous un compte fixe : reprenez `user: "0:0"` et `cap_add` du `compose.yaml` de la version. |
| `docker_dossier_socket_absent` | Le compose date d’avant le lecteur de Docker interne : ajoutez sous `tmpfs` la ligne `/run/iportail-docker:size=1m,uid=1001,gid=1002,mode=0750` (avec `user: "0:0"`) du `compose.yaml` de la version. |
| `docker_socket_groupe_refuse` | La socket appartient au compte ou au groupe du portail : rendez-lui son groupe habituel (`chgrp docker /var/run/docker.sock`). |
| `docker_amont_actif`, `docker_amont_permissif`, `docker_amont_refuse`, `docker_amont_injoignable`, `docker_amont_invalide`, `docker_amont_sans_root`, `docker_amont_socket_montee` | Lecture de Docker par un socket-proxy existant : voir [Brancher Iportail sur un socket-proxy existant](#brancher-iportail-sur-un-socket-proxy-existant-installations-de-type-deployrr). |
| `identite_refusee` | Ajoutez `cap_add: [SETUID, SETGID]`, ou lancez le conteneur en `user: "1000:1000"` (sans lecture de Docker). |

Pour le mode détaillé, transmettez `IPORTAIL_LOG_DETAIL=1` au service `portail` dans votre surcharge Compose et recréez le conteneur. Le fichier `.env` sert à l’interpolation Compose. La configuration doit transmettre la variable au processus. Retirez la variable et recréez le service après le diagnostic.

Le journal technique est limité à 1 Kio par événement. Un même événement standard, ou un même message `journal_*`, est émis au plus une fois par minute. Les messages `journal_*` sont limités à 120 par minute. Les causes persistantes des collectes instrumentées sont limitées à une occurrence par cause et intégration toutes les dix minutes. Le lecteur Atelier est limité à une occurrence par code toutes les cinq minutes, même s’il redémarre.

Les messages `journal_*` et les détails d’erreur sont expurgés avant d’être écrits, dans tous les modes. Le filtre retire les liens, courriels, adresses IP et matérielles, jetons, paires clé=valeur sensibles, codes d’installation ou de secours et longues chaînes opaques. Il retire aussi les valeurs des variables d’environnement secrètes ou désignant un hôte (`*_PASSWORD`, `*_TOKEN`, `*_URL`…). Les sorties libres des dépendances et des sous-processus restent hors de ce journal, y compris en mode détaillé. Une erreur inattendue n’y livre que son type et ses codes. En mode détaillé, elle ajoute ses lignes de code et les messages expurgés de l’erreur et de ses causes, 200 caractères au plus chacun. Un message peut alors contenir une donnée que le filtre ne reconnaît pas : réservez ce mode au diagnostic. Les codes d’erreur Node (`code=ECONNRESET`) restent lisibles.

Docker gère la rétention. Vous pouvez définir le pilote `local` et un plafond dans la section `logging` du service `portail` de votre `compose.yaml`, par exemple trois fichiers de 10 Mio par conteneur.

```yaml
services:
  portail:
    logging:
      driver: local
      options:
        max-size: "10m"
        max-file: "3"
```

Appliquez ce réglage avec `docker compose up -d`. Le volume de données reste monté et le nouveau pilote gère les journaux du nouveau conteneur. Consultez-les avec [`docker compose logs`](https://docs.docker.com/reference/cli/docker/compose/logs/) et réglez leur conservation selon la [documentation du pilote `local`](https://docs.docker.com/engine/logging/drivers/local/).

### Créer le compte

Sur un volume neuf, l’opérateur autorise la création du premier compte avec un code temporaire, lisible seulement sur l’ordinateur qui fait tourner Iportail.

Avec Docker Compose, affichez le journal du service `portail` depuis le dossier de l’installation :

```sh
docker compose logs portail
```

Repérez la ligne `installation_code` : elle indique le code, son heure d’expiration (fuseau du conteneur) et l’adresse `/admin/` à ouvrir. Avec le profil Caddy du dépôt, ajoutez `-f deploiement/https/compose.yaml` après `docker compose`.

Si le journal ne contient pas le code en cours de validité, lisez le fichier protégé dans l’emplacement actif du volume :

```sh
docker compose exec -u 1000 portail node -p 'const { cheminsDonnees, dossierDonneesConfigure } = require("./server/chemins-donnees.js"); require("node:fs").readFileSync(cheminsDonnees(dossierDonneesConfigure(process.env)).codeInstallation, "utf8").trim()'
```

Avec `npm run dev`, exécutez la même commande à partir de `node`, depuis la racine du dépôt et avec le même `DATA_DIR` si vous l’avez défini.

Un seul code est valide à la fois, pendant 15 minutes. Après expiration, la première tentative de saisie crée un nouveau code : relisez le journal ou le fichier. Le code n’est écrit dans le journal que tant qu’aucun compte n’existe. Dès l’enregistrement du mot de passe, un code renouvelé reste dans le seul fichier protégé. Un conteneur recréé ou un volume restauré qui contient déjà un compte n’affiche aucun code. La confirmation du second facteur invalide le code et retire son fichier. Le journal du conteneur garde la trace de l’ancien code : il ne sert plus à rien, mais ne partagez pas ce journal avant la fin de l’installation.

#### Saisir le code et activer la double authentification

1. Recopiez le code temporaire (minuscules, espaces et tiret sont acceptés), choisissez un nom d’utilisateur, puis saisissez et confirmez un mot de passe de 12 caractères ou plus.
2. Ajoutez la clé fournie par l’assistant à votre application d’authentification, puis saisissez le code à six chiffres. Conservez les codes de secours en lieu sûr. Chaque code de secours est utilisable une fois.
3. Retournez à l’accueil, ouvrez Réglages, choisissez la carte Visiteur et connectez-vous. Configurez les intégrations nécessaires dans Réglages. Le portail fonctionne sur une machine dépourvue de NAS, de domotique et de lecteurs multimédias.

Si l’installation ne s’ouvre pas, vérifiez l’URL, le port et la liste `HOTES_ADMIN`. Si vous avez fermé l’assistant avant la confirmation du second facteur, relancez `npm run dev` ou redémarrez le conteneur avec `docker compose restart portail`, puis relisez le code dans le fichier protégé. Évitez les captures de l’assistant pendant l’affichage de la clé et des codes de secours.

### Conserver les données

Compose conserve les données dans le volume nommé `donnees-portail`. Sauvegardez ce volume dans un emplacement protégé. Il contient les comptes, les réglages et les secrets des intégrations. Arrêtez la seule instance qui écrit pendant une sauvegarde à froid ou une restauration. `docker compose down` arrête le service et garde le volume. L’option `-v` supprime les données du volume.

Pour sélectionner une intégration qui lit un dossier, déclarez un volume dédié et le chemin **dans** le conteneur. Les chemins de l’hôte et ceux du conteneur appartiennent à deux espaces distincts. Le service Fichiers a besoin de droits d’écriture dans son volume utilisateur. Pour une source de supervision, utiliser un montage en lecture seule limité aux données nécessaires.

### Raccorder le dossier de l’app Fichiers

Choisissez sur l’hôte le dossier que Fichiers doit ouvrir. Pour retrouver les fichiers d’une ancienne installation, utilisez son dossier partagé d’origine. Pour démarrer avec un partage vide, créez un dossier `partage` à côté de `compose.yaml` avec `mkdir -p partage`. Le processus du portail (UID et GID 1000 dans l’image) doit pouvoir y lire, créer et renommer des fichiers.

Dans `.env`, renseignez `IPORTAIL_DOSSIER_FICHIERS` avec le chemin du dossier partagé dédié. Une valeur vide démarre le portail sans partage. Avec un chemin renseigné, `.env` charge `compose.fichiers.yaml`. Le montage exige que ce dossier existe déjà. Si vous avez écrit votre propre `COMPOSE_FILE`, gardez votre liste de fichiers et votre séparateur, puis ajoutez `compose.fichiers.yaml` en dernier. Si vous sélectionnez vos fichiers avec `-f` en ligne de commande, ajoutez de même `-f compose.fichiers.yaml` à vos commandes de validation et de démarrage.

```sh
docker compose config --quiet
docker compose up -d
```

Ouvrez **Fichiers → Partage**. Un partage vide affiche **« Partage » est vide** et propose la création d’un dossier. Avec un dossier existant, vérifiez qu’un fichier connu est visible. Conservez le `.env` et le dossier partagé lors des mises à jour; sauvegardez ce dossier séparément du coffre et du volume du portail.

### Quota et réserve de Fichiers

Fichiers limite les envois, les copies et les modifications de texte à une écriture volumineuse à la fois par instance. Le quota inclut la corbeille. `FICHIERS_QUOTA_OCTETS` fixe la taille totale des fichiers à 1 Tio par défaut. `FICHIERS_RESERVE_OCTETS` conserve 1 Gio libre par défaut sur le système de fichiers de destination. Les deux valeurs sont exprimées en octets. Quand une très grande arborescence dépasse la limite de mesure, le quota par défaut s’appuie sur la réserve de disque. Une limite personnalisée exige une mesure complète. Pour un volume utilisé aussi par d’autres applications ou instances, configurer un quota du système de fichiers à la source.

## Réinstaller depuis un export du coffre

1. Sur l’installation d’origine, ouvrez **Réglages → Sécurité → Coffre** depuis une session administrateur. Saisissez votre mot de passe actuel et choisissez une phrase de passe distincte, puis exportez le fichier `.ipcoffre`. Conservez le fichier et la phrase séparément.
2. Préparez l’installation cible avec un nouveau volume. Reprenez dans sa configuration de confiance les origines exactes des services, les paramètres réseau et les montages qui lui sont nécessaires. Créez son compte administrateur et configurez la double authentification.
3. Dans **Réglages → Sécurité → Coffre**, choisissez l’archive et saisissez le mot de passe de l’installation cible et la phrase de l’archive. Sélectionnez **Vérifier le fichier**. Vérifiez la liste des valeurs à restaurer.
4. Si l’aperçu indique un conflit, corrigez la configuration cible ou utilisez un volume neuf. L’import protège les valeurs déjà configurées. Pour le catalogue, un état créé automatiquement au premier démarrage peut être remplacé. Pour confirmer, ressaisissez le mot de passe et la phrase, puis sélectionnez **Restaurer le coffre**. Redémarrez Iportail et vérifiez les intégrations restaurées.

Après l’import, vérifiez l’accessibilité des adresses **depuis le conteneur**. Si une adresse utilise un nom de service Docker, raccordez Iportail au réseau qui publie cet alias avec l’[option réseau média](#réinstaller-avec-un-réseau-média-existant), ou renseignez une adresse LAN résoluble et accessible depuis le conteneur. Un accès approuvé dans le coffre autorise l’origine. La résolution du nom et la connexion restent nécessaires.

Les widgets de conteneurs utilisent le [proxy Docker en lecture seule](#lecture-de-docker). Elle est comprise dans le `compose.yaml` publié : vérifiez que le conteneur est en bonne santé avec `docker compose ps` après l’import. Si Synology utilise une empreinte de certificat approuvée localement, reprenez aussi `SYNOLOGY_CERT_SHA256` dans la configuration du conteneur après vérification du certificat.

L’archive v1 utilise scrypt avec un sel aléatoire et AES-256-GCM. Elle transporte les entrées utilisables déjà enregistrées dans le coffre, indépendamment de la clé de l’installation d’origine. Les alias Lumières, favoris, styles et liens Fichiers repris dans le coffre sont inclus, ainsi que la disposition courante et le texte des mentions légales. Réinstallez les modules nécessaires aux placements et rendez leurs montages disponibles. Remontez les médias Fichiers à la racine configurée sur la cible afin de retrouver les liens. L’export dans Réglages exclut le compte administrateur et l’import y garde le compte de l’installation cible. L’historique, les médias et les réglages qui résident encore hors du coffre se reprennent selon le [guide du volume](sauvegarde-volume.md).

Pour un connecteur personnalisé, autorisez l’origine exacte de son accès et, si elle existe, de son adresse par défaut avec `BOUTIQUE_<ID>_URL_ORIGINES`. Mettez l’identifiant en majuscules et remplacez les tirets par des tirets bas. Par exemple, pour `capteur-maison`, utilisez `BOUTIQUE_CAPTEUR_MAISON_URL_ORIGINES`. L’archive seule ne peut changer ni la définition associée à un accès déjà présent ni la vérification du certificat TLS. Une exception TLS locale doit être approuvée séparément sur le serveur de destination.

Si l’Atelier 3D possède encore d’anciennes fiches de filament, démarrez-le avant l’export pour qu’il reprenne leurs réglages. Sur le volume neuf, ces réglages sont conservés dans le coffre même si l’Atelier reste désactivé. Les photos se rétablissent avec la sauvegarde du volume.


L’archive utilise scrypt avec un sel aléatoire et AES-256-GCM. Elle transporte les entrées utilisables déjà enregistrées dans le coffre, indépendamment de la clé de l’installation d’origine. Les alias Lumières repris dans le coffre sont inclus. Les comptes du portail, l’historique, les médias et les réglages qui résident encore hors du coffre se reprennent selon le [guide du volume](sauvegarde-volume.md).

Si le coffre contient le profil client ou le lot de certificats et la clé MQTT de l’Atelier 3D, l’export produit une archive v2. Utilisez une image Iportail compatible v2 pour la restaurer. Les exports sans ce matériel restent en v1 et les archives v1 restent lisibles. Vous pouvez importer avec l’Atelier désactivé puis le réactiver et redémarrer pour qu’il retrouve le matériel. L’import signale un conflit si la cible contient un matériel différent, des fichiers historiques en attente de reprise ou des montages explicites de ce matériel. Les montages d’origine se reprennent séparément.

### Compléter un export ancien avec ses accès d’environnement

Cette préparation 0.2.38 s’effectue hors ligne, dans un répertoire privé. Pour reprendre une 0.2.35 arrêtée, préparez une copie privée du volume et de sa configuration. Utilisez l’image d’origine pour exporter le coffre depuis la copie, avec la clé locale du coffre selon le mode de stockage d’origine. Conservez la clé locale, le fichier d’environnement, les archives et la phrase de passe dans des emplacements protégés distincts. La phrase se fournit sur l’entrée standard par un canal privé sans écho.

Depuis les outils de la 0.2.38, complétez ensuite l’export avec l’environnement effectif de la même installation. Faites résoudre le `.env` par Compose et conservez cette configuration dans un fichier JSON privé sous la forme d’un objet de chaînes. Le fichier résolu préserve les valeurs comprenant des caractères spéciaux. Évitez de le faire transiter par le terminal ou les journaux.

```sh
node outils/coffre-portable.mjs completer ancien.ipcoffre ancien-environnement.json reprise.ipcoffre
```

La commande crée une archive neuve et chiffrée. Les accès d’intégration reconnus manquants y sont ajoutés. Une valeur différente déjà présente ou une origine liée incohérente interrompt la préparation en indiquant uniquement les noms concernés. La clé locale du coffre et les références aux fichiers de secrets, les ports, hôtes d’administration, paramètres de proxy, chemins, montages et autorisations `*_ORIGINES` restent dans la configuration de l’hôte. L’archive préparée exclut le compte administrateur d’origine.

Sur la cible, créez son compte et configurez la double authentification. Ouvrez **Réglages → Sécurité → Coffre**, choisissez l’archive préparée, puis sélectionnez **Vérifier le fichier**. Sur une cible sans origine configurée pour une adresse, l’aperçu peut proposer le protocole, l’hôte et le port à autoriser. Vérifiez la liste, cochez la confirmation, puis sélectionnez **Restaurer le coffre**. Les adresses déjà restreintes par une configuration explicite restent soumises à cette configuration. Une fois la reprise vérifiée, le coffre de la cible peut être exporté de nouveau. La cible suivante demandera sa propre approbation des origines.

### Utiliser l’outil du conteneur

Arrêtez l’instance qui écrit sur le volume. Lancez l’outil dans l’image Iportail avec l’utilisateur non privilégié de l’image, le volume privé monté en écriture et la même configuration serveur. Montez l’emplacement de l’archive séparément. Fournissez la phrase sur l’entrée standard, par un canal privé sans écho ni journalisation. Les arguments de l’outil contiennent uniquement des chemins et l’empreinte de l’aperçu.

```sh
DATA_DIR=/donnees node outils/coffre-portable.mjs exporter /transfert/coffre.ipcoffre
DATA_DIR=/donnees node outils/coffre-portable.mjs apercu /transfert/coffre.ipcoffre
DATA_DIR=/donnees node outils/coffre-portable.mjs importer /transfert/coffre.ipcoffre EMPREINTE_DE_L_APERCU
```

La commande d’export exige un nom de fichier neuf. La commande d’aperçu de la cible renvoie l’empreinte à passer à l’import. Relancez l’aperçu si la configuration a changé. Un nouvel import de la même archive après vérification retrouve les valeurs identiques et ne les réécrit pas.

Pour reprendre le compte administrateur d’origine, exportez d’abord le coffre avec l’outil du conteneur sur l’installation d’origine arrêtée. Faites l’aperçu puis l’import hors ligne **avant le premier démarrage** de la destination. Le volume cible doit être vierge de tout compte. Gardez le mot de passe du compte d’origine et son application d’authentification. En production, la restauration accepte un compte dont le second facteur était déjà confirmé. Les sessions restent propres à l’installation et la première connexion exige une nouvelle authentification.

## Construire une image allégée

La commande d’installation ci-dessus construit l’image intégrale. Depuis la racine du dépôt, ces commandes créent des images locales distinctes pour les installations qui utilisent moins d’intégrations.

```sh
# Sans Apple TV, Atelier 3D ni PlayStation.
docker build -t iportail:sans-python \
  --build-arg AVEC_APPLETV=0 \
  --build-arg AVEC_ATELIER3D=0 \
  --build-arg AVEC_PLAYSTATION=0 .

# Sans le relais go2rtc embarqué.
docker build --target sans-go2rtc -t iportail:sans-go2rtc .

# Combiner les deux choix.
docker build --target sans-go2rtc -t iportail:allege \
  --build-arg AVEC_APPLETV=0 \
  --build-arg AVEC_ATELIER3D=0 \
  --build-arg AVEC_PLAYSTATION=0 .
```

Chaque argument vaut `1` par défaut. Passez à `0` uniquement ceux des modules que vous voulez omettre avec leur environnement Python. Choisissez `sans-go2rtc` si votre installation se passe du relais embarqué. Cette cible ne fournit pas le direct qui dépend de ce relais. Les arguments de construction s’appliquent aux deux cibles. `MODULES_DESACTIVES` règle la disponibilité des modules à l’exécution.

## Accès distant et séparation des rôles

Pour accéder à l’administration depuis un autre appareil, configurez le profil HTTPS avant d’exposer l’adresse. Autorisez les valeurs `Host` effectivement transmises, port compris si le proxy le conserve. Activez le cookie Secure et la double authentification. Faites confiance uniquement aux adresses des relais contrôlés et gardez le port d’administration inaccessible directement depuis Internet. Voir [le suivi du profil HTTPS](https://github.com/mcflykid/Iportail/issues/115).

`ROLE=unique` sert l’accueil et l’administration sur la même écoute. Pour une séparation physique, `ROLE=prive` sert l’administration et `ROLE=public` sert l’accueil en lecture seule. La configuration publique ne reçoit aucun accès aux services privés. Utilisez `ROLE=tout` pour les essais locaux avec deux écoutes. Consultez la référence avant de modifier les adresses d’écoute.

Pour une supervision Docker facultative, utiliser la socket d’un proxy qui limite les méthodes et les routes de supervision. Voir [le suivi du proxy Docker](https://github.com/mcflykid/Iportail/issues/114).

### Profil HTTPS avec Caddy

Démarrer le profil avec `docker compose -f deploiement/https/compose.yaml up --build -d`, puis ouvrir `https://localhost:8443/admin/`. Le proxy Caddy est le seul service publié, sur la boucle locale. Il émet un certificat via sa propre autorité. Importer le certificat public de cette autorité dans le magasin de confiance du poste client avant la première connexion. Il se trouve dans le conteneur Caddy à `/data/caddy/pki/authorities/local/root.crt`. Conserver le volume Caddy privé, car il contient aussi la clé de cette autorité.

Le portail exige une double authentification et un cookie Secure. Il accepte les requêtes administratives de l’adresse du proxy sur le réseau de transit, avec le `Host` configuré, port inclus. Le contrôle utilise le pair TCP. Seule la sonde de santé peut passer par la boucle locale du portail. Pour employer un autre nom, renseigner `IPORTAIL_ADMIN_HOTE` avec le nom DNS attendu, sans port. Réserver la publication du proxy au réseau d’administration. Utiliser une instance `ROLE=public` distincte pour le site Internet.

Si l’assistant affiche « HTTPS requis » alors que l’adresse commence par `https://`, vérifiez que le proxy transmet `X-Forwarded-Proto: https` après terminaison TLS et que son adresse figure dans `PROXY_AUTORISES` avec `TRUST_PROXY=1`. Le proxy doit fixer cet en-tête d’après la connexion qu’il reçoit.

## Paramètres

La [référence des variables d’environnement](variables-environnement.md) indique leur portée et leurs valeurs par défaut. L’image et les intégrations disponibles dépendent des modules livrés dans la copie du dépôt.

## Reprendre les accès déjà fournis par le serveur

Les accès d’intégration repris dans le coffre entrent dans le fichier portable. Vérifiez la restauration sur une cible d’essai avant de retirer les doublons de la configuration du conteneur. Conservez les montages et les listes d’origines autorisées dont les intégrations ont besoin. Pour la clé qBittorrent et les webhooks Discord, l’export du coffre reprend les valeurs fournies par le serveur, y compris les fichiers montés. Tant que la source serveur est configurée, elle reste active et la copie importée sert au retrait de cette source. Pour un salon Discord, une adresse enregistrée dans Réglages garde la priorité.

Les abonnements et vues d’Actualités sont repris lors de la réactivation du module. Les articles et l’historique sont récupérables avec la sauvegarde du volume.

## Pont Philips Hue en HTTPS

Définir `HUE_URL` avec l’adresse HTTPS locale du pont et garder la clé d’application dans le coffre. Pour un certificat reconnu, le portail vérifie la chaîne de confiance et le nom du pont. Avec une autorité privée déjà approuvée, monter le fichier PEM en lecture seule et déclarer `HUE_CA_FICHIER`. Pour une connexion par IP, `HUE_NOM_TLS` indique le nom certifié du pont.

Si la chaîne du pont est inconnue, l’administrateur peut approuver l’empreinte SHA‑256 du certificat présenté par son pont. Effectuer ce premier contrôle depuis un réseau local maîtrisé et confirmer l’identité du pont avant d’enregistrer l’empreinte. Comparer à une valeur obtenue par un canal de confiance quand elle est disponible. La commande suivante lit le certificat TLS sans transmettre de clé Hue. Remplacer l’adresse d’exemple et le port par ceux du pont local.

```sh
openssl s_client -connect pont-hue.example.test:443 -showcerts </dev/null |
  openssl x509 -noout -subject -fingerprint -sha256
```

Recopier les 32 octets hexadécimaux de l’empreinte dans `HUE_CERT_SHA256` dans l’environnement du service `portail`. L’empreinte peut contenir des deux-points. Ce réglage donne la priorité à l’empreinte, même si `HUE_CA_FICHIER` est renseigné. Tant que le certificat présenté correspond et reste dans sa période de validité, Iportail peut utiliser le pont par IP. Si le certificat change, Iportail bloque les échanges avec le pont et signale le changement dans son journal. Vérifier la cause du changement avant d’approuver une nouvelle empreinte et de redémarrer Iportail.

## Origines de l’imprimante et du direct de la caméra

Si les adresses de ces services sont enregistrées dans le coffre, autoriser leurs origines exactes dans l’environnement du service `portail`. Reprendre le protocole, l’hôte et le port tel qu’il figure dans l’adresse, sans chemin, identifiant ni mot de passe. Si l’adresse omet le port, l’omettre aussi dans l’origine.

- **Imprimante**. Déduire `IMPRIMANTE_URL_ORIGINES` de l’adresse `IMPRIMANTE_URL` existante, par exemple `http://imprimante.example.test:631`. Garder le réglage `HP_DESKJET_URL` si utilisé. Le complément HP et la collecte IPP doivent viser le même hôte.
- **Direct de la caméra Chambre**. Déduire `CAMERA_CHAMBRE_RTSP_ORIGINES` de l’adresse du flux enregistrée, par exemple `rtsp://camera.example.test:554`. Si le flux utilise RTSPS, conserver `rtsps://` et son port. Garder `CAMERA_CHAMBRE_URL` pour l’aperçu et les identifiants du direct dans le coffre.

## Joindre des services sur un autre réseau Docker

Activez l’[option de réseau média](#réinstaller-avec-un-réseau-média-existant) et indiquez le réseau des intégrations. Le nom de service enregistré dans le coffre doit correspondre à un alias disponible sur ce réseau. [Réseaux Compose](https://docs.docker.com/reference/compose-file/networks/)

## Lire les mesures de l’hôte Linux

Dans `.env`, renseignez `IPORTAIL_MESURES_HOTE=1`, vérifiez avec `docker compose config --quiet` puis lancez `docker compose up -d`. Cette option active la collecte et monte en lecture seule les sources Linux nécessaires au CPU, à la mémoire, au réseau et aux disques. Les historiques sont accumulés dans le volume Iportail. La première mesure de débit nécessite deux relevés.

Les débits réseau sont lus dans les compteurs de `/sys/devices` (déjà monté) : l’option ne monte plus `/proc/1/net/dev`, que les noyaux Linux récents refusent et qui empêchait alors le conteneur de démarrer. Déclarez `SUPERVISION_INTERFACE` et, si nécessaire, `SUPERVISION_DISQUE` dans le fichier local `iportail.env` pour sélectionner une interface ou un disque précis. Les capteurs disponibles dépendent de l’hôte. L’état des grappes RAID logicielles (Linux md) est lu dans `/sys/block`, déjà monté par cette option.

### Mesurer l’espace des volumes

Iportail ne mesure que les volumes que vous lui montrez. Sur chaque volume à suivre, créez un **dossier vide** : le portail mesure l’espace du disque qui le contient sans voir vos fichiers. La version [pas à pas pour débutants](debutant.md#mesurer-lespace-dun-volume) détaille chaque commande. Ajoutez un fichier `compose.volumes.yaml` à côté de `compose.yaml` :

```yaml
services:
  portail:
    volumes:
      # Remplacez la partie gauche par votre dossier vide. Noms acceptés à droite : systeme, data, home.
      - /chemin/du/volume/dossier-vide:/lecture/supervision/volumes/data:ro
```

Ajoutez `:compose.volumes.yaml` à la fin de la ligne `COMPOSE_FILE` de votre `.env`, puis lancez `docker compose up -d`.

## Lire la santé SMART des disques

L’app Serveur peut afficher l’état SMART de chaque disque, à la manière de [Scrutiny](https://github.com/AnalogJ/scrutiny) : résultat global, température, heures de fonctionnement, secteurs réalloués ou en attente, usure des SSD NVMe. Un disque passe « À surveiller » ou « Panne probable » selon des seuils inspirés de Scrutiny et des statistiques de pannes de Backblaze. Le widget **Disques**, variante **Santé des disques**, en donne le résumé sur une page privée.

1. Dans `.env`, renseignez `IPORTAIL_SMART=1`.
2. Dans `compose.smart.yaml`, retirez le `#` devant `devices:` et ajoutez une ligne par disque, par exemple `- /dev/sda:/dev/sda:r`. Gardez le même nom des deux côtés et le `:r` final. `ls /dev/sd* /dev/nvme*` sur le serveur liste les noms. Gardez une copie de ce fichier modifié : une nouvelle version le remplace.
3. Vérifiez avec `docker compose config --quiet`, puis lancez `docker compose up -d`. Le journal indique `smart_active`. Le premier relevé arrive environ 20 secondes après le démarrage, puis toutes les 30 minutes.

**Ce que l’option ajoute.** La capacité `SYS_RAWIO`, nécessaire aux commandes SMART des disques SATA, SAS et USB, et l’accès en lecture seule aux disques listés. Seul le superviseur du conteneur, qui reste root, les utilise : il lance `smartctl --json=c --all --nocheck=standby /dev/<disque>` avec un environnement réduit, un disque à la fois, 20 secondes et 1 Mo de sortie au plus. Il ne l’interprète pas : il transmet la sortie au portail (compte 1000), qui la lit comme une donnée non fiable. Le portail web n’a jamais accès aux disques. Aucune commande d’écriture, de test ou de réglage n’est envoyée, et un disque en veille n’est pas réveillé. Le numéro de série des disques n’est pas affiché.

**Disques NVMe.** Le noyau Linux exige en plus la capacité `SYS_ADMIN` pour lire leur journal de santé. Elle est large : ne retirez le `#` devant `- SYS_ADMIN` que si vous partagez un disque NVMe.

**Limites.** Un boîtier USB qui ne relaie pas SMART apparaît comme « SMART illisible ». Les disques d’un Synology se lisent dans l’app Synology, pas par cette option. Sans l’option, ou sans disque partagé, la rubrique et le widget l’indiquent sans erreur.

## Lecture de Docker

Le `compose.yaml` publié monte la socket `/var/run/docker.sock` de l’hôte, en lecture seule, dans `/iportail-moteur` : l’état, les mesures et les fiches des conteneurs fonctionnent dès `docker compose up -d`, sans réglage. Le journal l’indique au démarrage (`docker_lecture_active`). Si la socket est ailleurs (Docker sans root, par exemple), corrigez la ligne `source` ; pour vous passer de la lecture de Docker, retirez les lignes de ce montage. Le portail fonctionne alors aussi : ses widgets de conteneurs affichent « Lecture de Docker non configurée » avec un lien vers cette section.

**Un seul conteneur, deux comptes.** La socket Docker donne le contrôle total du serveur : qui l’ouvre peut lancer n’importe quel conteneur avec les droits de l’administrateur. Au démarrage, un petit superviseur (`server/superviseur.js`) lance deux processus sous des comptes différents :

- le lecteur de Docker, compte 1001, seul à pouvoir ouvrir la socket du moteur. Il expose une seconde socket, filtrée, qui n’accepte que la liste des conteneurs et des images, des statistiques ponctuelles et une inspection réduite ;
- le portail, compte 1000, exposé sur le Web, qui ne parle qu’à la socket filtrée. Il ne peut pas traverser le dossier `/iportail-moteur` (réservé au groupe du lecteur) et n’a pas le groupe de la socket.

Le conteneur démarre en root avec deux capacités seulement, `SETUID` et `SETGID`, et `no-new-privileges`. Chaque processus les perd en prenant son compte et vérifie qu’un retour en root est impossible, sinon il s’arrête. Le superviseur n’ouvre aucun port et ne lit aucune donnée externe ; il relance le lecteur s’il tombe, et arrête tout si le portail s’arrête, pour que Docker relance le conteneur. Le système de fichiers est en lecture seule, sauf le volume de données et deux espaces temporaires (`/tmp` et la socket filtrée).

Le groupe de la socket est lu au démarrage : rien à renseigner. Sur Synology et Docker Desktop, la socket appartient au groupe 0 (`root`) : le lecteur reçoit alors ce groupe, sans aucune capacité, et le portail jamais. Si la socket appartient au compte ou au groupe du portail (1000 ou 1002), la lecture de Docker est désactivée et le journal l’explique.

**Commandes dans le conteneur.** `docker compose exec` démarre en root sans capacité, qui ne peut pas lire le volume de données : ajoutez `-u 1000`, par exemple `docker compose exec -u 1000 portail node outils/diagnostic-installation.mjs unique`.

**Anciennes configurations.** Un Compose qui fixe `user: "1000:1000"` (ou n’ajoute pas `SETUID` et `SETGID`) démarre le portail comme avant, directement sous le compte 1000, sans lecture de Docker interne, avec un avertissement dans le journal si la socket est montée. Le volume `/donnees` reste au compte 1000 : aucune migration. Un ancien gardien séparé (service `proxy-docker` et `DOCKER_SOCKET`) continue de fonctionner ; la release propose désormais le conteneur unique.

### Réutiliser un proxy Docker partagé

Si l’installation dispose déjà d’un proxy Docker en lecture seule, monter son répertoire de socket en lecture seule dans Iportail. Dans l’environnement du service `portail`, définir `DOCKER_SOCKET` avec le chemin absolu de la socket du proxy dans le conteneur, par exemple `/docker-lecture/proxy.sock`, et `DOCKER_PROXY_PARTAGE=1`. Garder la socket du moteur accessible au proxy seul. Réserver au portail une politique qui refuse toutes les écritures et autorise uniquement les lectures nécessaires aux widgets et aux fiches.

Au démarrage puis toutes les minutes, Iportail vérifie que le proxy répond `403` ou `405` à `POST /containers/json?all=true` sans corps. Cette adresse sert à lister les conteneurs. Docker n’y définit aucune opération `POST`, donc même la transmission de la sonde au moteur ne peut rien modifier. Une autre réponse ou un délai dépassé bloque les lectures Docker jusqu’à un contrôle réussi. Le journal d’Iportail indique alors de vérifier le proxy. La sonde contrôle cette requête et Iportail limite ses propres lectures aux routes de supervision. Vérifier également la politique du proxy sur l’ensemble de ses routes. [Routes du moteur Docker](https://github.com/moby/moby/blob/v28.5.2/api/server/router/container/container.go).

Les suggestions de **Réglages → Conteneurs** utilisent la liste du proxy partagé. Sur un conteneur à proposer, définir les trois étiquettes suivantes. L’identifiant doit correspondre exactement au nom Docker du conteneur.

```yaml
labels:
  org.iportail.service.id: atelier-demo
  org.iportail.service.groupe: Utilitaires
  org.iportail.service.nom: Atelier démo
```

Les groupes sont **Médias**, **Automatisation**, **Maison**, **Appareils**, **Serveur** et **Utilitaires**. Le nom affiché comporte au plus 40 caractères, avec des lettres, des chiffres, des espaces ou une ponctuation simple. Deux services peuvent porter le même nom affiché. Leur identifiant les distingue. Iportail ignore les autres étiquettes et attend une confirmation de l’administrateur avant d’ajouter un widget sur une page privée.

**Nouveaux conteneurs.** Sans aucune étiquette, un conteneur en marche qui n’a pas de widget est proposé dans **Réglages → Conteneurs → Nouveaux conteneurs**, avec les boutons **Ajouter** et **Ignorer**. La découverte réutilise la liste déjà lue pour les widgets : aucune route ni écriture de plus vers le proxy. Rien n’est ajouté sans votre accord. Un conteneur ignoré est mémorisé par son nom dans le coffre (volume de données, donc dans l’export et l’import par phrase de passe) et n’est plus proposé, même après un redémarrage ; **Réafficher les conteneurs ignorés** efface cette liste.

### Brancher Iportail sur un socket-proxy existant (installations de type Deployrr)

Sur un serveur organisé comme [Deployrr](https://github.com/SimpleHomelab/Deployrr), un socket-proxy (`linuxserver/socket-proxy` ou `tecnativa/docker-socket-proxy`) donne déjà accès à Docker aux autres outils, par le réseau (`tcp://socket-proxy:2375`). Iportail peut s’y brancher de la même façon. La socket du moteur n’est alors plus montée dans Iportail, et son lecteur de Docker interne reste devant le proxy : deux filtres indépendants, chacun arrête ce que l’autre laisserait passer.

1. **Réglez le proxy en lecture seule.** `POST=0` (valeur par défaut), `CONTAINERS=1` et `IMAGES=1`. Laissez à `0` tout le reste (`EXEC`, `VOLUMES`, `ALLOW_START`, `ALLOW_STOP`…). Iportail ne lit que la liste des conteneurs et des images, l’inspection d’un conteneur et ses statistiques ponctuelles.
2. **Donnez-lui un réseau dédié.** Créez un réseau interne, par exemple `docker network create --internal proxy-iportail`, et ajoutez-le au service du proxy dans son propre Compose (bloc `networks`, avec `external: true`). Ne mettez sur ce réseau que le proxy et Iportail : un réseau interne n’a pas de sortie vers Internet, et aucun autre conteneur ne peut interroger le proxy par ce chemin.
3. **Activez l’option.** Téléchargez `compose.docker-amont.yaml` avec les autres fichiers d’options (voir le README), puis renseignez dans `.env` :

   ```sh
   IPORTAIL_DOCKER_AMONT=tcp://socket-proxy:2375
   IPORTAIL_DOCKER_RESEAU=proxy-iportail
   ```

   Vérifiez avec `docker compose config --quiet`, puis lancez `docker compose up -d`. L’option retire le montage de la socket du moteur et ajoute le réseau du proxy. Elle se place juste après `compose.yaml` dans `COMPOSE_FILE` : les autres options s’ajoutent normalement.
4. **Contrôlez le journal** (`docker compose logs portail`). `docker_amont_actif` confirme que le proxy refuse les écritures et que la lecture de Docker passe par lui.

**Règles appliquées.** `IPORTAIL_DOCKER_AMONT` n’accepte que `tcp://`, vers un nom de service Docker (sans point) ou une adresse IP, avec un port facultatif (2375 par défaut), sans identifiant, chemin ni paramètre. À chaque lecture, le nom est résolu, toutes les adresses obtenues doivent appartenir à un réseau privé (10.x, 172.16 à 172.31, 192.168.x, ou IPv6 privée) : boucle locale, lien local, adresse publique et réponse mêlée sont refusées. La connexion se fait à l’adresse vérifiée. Aucune redirection n’est suivie ; chaque lecture est limitée à 1 Mio et à quelques secondes. Le lecteur interne (compte 1001) n’a ni socket ni groupe de socket. Il ne transmet que sa liste de lectures et refuse toute écriture, même si le proxy l’accepterait.

**Sonde au démarrage.** Le lecteur envoie au proxy `POST /containers/json?all=true` sans corps. Docker ne définit cette route qu’en lecture : la requête ne peut rien modifier. Un proxy en lecture seule répond `403` ou `405`.

| Journal | Signification |
| --- | --- |
| `docker_amont_actif` | Le proxy refuse les écritures : les deux filtres sont en place. |
| `docker_amont_permissif` | Le proxy a accepté l’écriture d’essai. Iportail continue de filtrer, mais le second filtre manque : réglez `POST=0`. |
| `docker_amont_refuse` | Le nom ne désigne pas une adresse de réseau privé. Utilisez le nom du service du proxy sur le réseau partagé. |
| `docker_amont_injoignable` | Le proxy ne répond pas : vérifiez son nom, son port et le réseau partagé. Les widgets affichent « Docker indisponible » en attendant, le reste du portail fonctionne. |
| `docker_amont_invalide` | L’adresse n’a pas la forme `tcp://nom-du-service:2375`. La lecture de Docker est désactivée. |
| `docker_amont_sans_root` | Le conteneur ne démarre pas en root : reprenez `user: "0:0"` et `cap_add` du `compose.yaml` de la version. |
| `docker_amont_socket_montee` | La socket du moteur est encore montée : elle n’est pas utilisée. Activez l’option par `.env` pour retirer son montage. |

**À savoir.** Le portail et le lecteur partagent le réseau du conteneur. Si le portail était compromis, il pourrait interroger le proxy directement, sans le lecteur : c’est pourquoi le proxy doit lui-même refuser les écritures, et pourquoi Iportail le vérifie au démarrage. Un ancien réglage `DOCKER_SOCKET` reste prioritaire : retirez-le pour utiliser l’amont.

### Mises à jour d’images disponibles

Le widget Santé des conteneurs indique les images dont une version plus récente est publiée pour le même tag. Il ne met rien à jour : aucun `pull`, aucun redémarrage, aucune écriture Docker. Le proxy de lecture ne laisse passer que la liste des images, avec leurs empreintes (`RepoDigests`).

- **Registres interrogés** : Docker Hub, `ghcr.io`, `lscr.io` (alias de `ghcr.io`) et `quay.io`, par HTTPS, avec un jeton anonyme. Les autres registres, les registres privés et les erreurs donnent « mise à jour inconnue », sans erreur bloquante. Aucun identifiant de registre n’est lu.
- **Comparaison** : l’empreinte publiée pour le tag est comparée à celle de l’image locale. Si elles diffèrent, le portail compare le manifeste de l’architecture de l’hôte dans l’index multi-architecture publié et dans l’index local : un changement limité à une autre architecture n’est pas signalé. Les images épinglées par empreinte sont indiquées « épinglées ».
- **Limites** : deux requêtes en parallèle, 8 secondes par requête, 512 Kio par manifeste, aucune redirection suivie, adresses résolues publiques seulement et connexion à l’adresse vérifiée, TLS vérifié. Résultats gardés 6 heures. Un « 429 » ou un quota Docker Hub presque épuisé suspend le registre concerné au moins une heure.
- **« Mise à jour inconnue »** : l’infobulle du widget en donne la raison (liste des images refusée, image construite sur place, registre privé, quota…), et le journal la résume en une ligne par cycle (`[images] … non vérifiée(s) : …`). « Liste des images sans empreinte » signale un proxy de lecture resté sur une ancienne image.
- **Proxy de lecture dans un conteneur séparé** : si le proxy de lecture (`node server/docker-proxy.js`) tourne dans un autre conteneur que le portail, ce conteneur doit utiliser **la même image** que le portail et être mis à jour en même temps. Le proxy annonce sa construction à chaque réponse ; en cas d’écart, le journal l’indique (`[docker] Proxy de lecture Docker sur une autre image que le portail`) et Réglages affiche « Proxy de lecture Docker à mettre à jour ».
- Seul le rôle privé affiche cet état. L’idée vient de [Diun](https://github.com/crazy-max/diun) (licence MIT, CrazyMax).
