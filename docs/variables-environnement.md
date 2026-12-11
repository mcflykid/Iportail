# Variables d’environnement

Cette référence décrit les paramètres du service Iportail et de la construction locale. La configuration minimale est dans le [guide d’installation](installation.md). Une intégration facultative reste inactive ou affiche un état non configuré tant que ses accès manquent. Privilégiez le coffre dans Réglages pour les accès d’intégration pouvant y être saisis. Sur une installation existante, Iportail reprend les accès compatibles fournis par le serveur au démarrage, sans écraser une valeur présente dans le coffre. Pour les lecteurs qui acceptent un suffixe `_FILE`, fournissez le chemin interne d’un fichier privé monté en lecture seule. La variable directe est prioritaire pour les lecteurs qui utilisent cette convention.

Gardez dans la configuration du conteneur le choix de l’image, du rôle, des écoutes, des réseaux, des montages et des origines d’intégration approuvées. Après [import du coffre](installation.md#réinstaller-depuis-un-export-du-coffre), vérifiez les accès avant de retirer leurs anciennes copies de l’environnement source.

## Démarrage, protection et stockage

| Variable | Rôle et valeur par défaut |
| --- | --- |
| `ROLE` | `unique` dans l’image et Compose. Le lancement Node choisit `tout` quand la variable manque. `prive` ouvre l’écoute administrateur. `public` ouvre seulement l’écoute visiteur. |
| `DATA_DIR` | Dossier persistant. `/donnees` dans l’image et `data/runtime` en lancement Node. |
| `IPORTAIL_RANGEMENT` | Vide par défaut, le volume historique est [rangé automatiquement au démarrage privé](migration-volume.md#migration-automatique-au-démarrage). `v1` exige une [préparation explicite avec archive chiffrée](migration-volume.md#activation-commandée-au-démarrage) avant le démarrage privé. |
| `NODE_ENV` | `production` dans l’image. Ce mode refuse l’accès sans mot de passe. |
| `IPORTAIL_LOG_DETAIL` | Désactivé par défaut. `1` ajoute au [journal du conteneur](installation.md#consulter-les-journaux-du-conteneur) les étapes de niveau `DETAIL`, ainsi que les messages expurgés et les lignes de code d’une erreur inattendue. À retirer après le diagnostic. |
| `IPORTAIL_LOG_FORMAT` | Texte lisible par défaut, une ligne par événement. `json` écrit un objet JSON par ligne pour les outils de collecte. La rotation se règle dans la section `logging` du service, voir le [guide d’installation](installation.md#consulter-les-journaux-du-conteneur). |
| `IPORTAIL_LOG_COULEUR` | Couleurs du format texte, actives par défaut. `0` les retire, `1` les impose. Sans ce réglage, `NO_COLOR` ou `FORCE_COLOR=0` les retirent aussi. |
| `IPORTAIL_PROFIL_MEMOIRE` | Actif par défaut. Les alertes `memoire_haute` nomment les lignes de code qui retiennent la mémoire. `0` coupe cet échantillonnage, les tailles restent journalisées. |
| `DEV` | `1` pour les essais locaux. Désactivé dans l’image. Avec ce réglage, les écoutes non précisées se lient à la boucle locale. |
| `HOTE_ADMIN`, `PORT_ADMIN` | Adresse et port d’écoute administrateur. `0.0.0.0` sans `DEV`, `127.0.0.1` en développement et port 8081. Le port publié dépend de Compose ou du proxy. |
| `HOTE_PUBLIC`, `PORT_PUBLIC` | Adresse et port d’écoute pour les rôles `public` et `tout`. Mêmes règles d’adresse et port 8080. |
| `HOTES_ADMIN` | Valeurs Host exactes, séparées par une virgule. Compose déclare les hôtes de boucle locale. |
| `COOKIE_SECURE` | `1` derrière HTTPS pour cookie Secure et HSTS. Désactivé par défaut. |
| `TRUST_PROXY`, `PROXY_AUTORISES` | `1` pour prendre en compte l’en-tête du relais prévu. Liste des adresses IP de relais approuvés, vide par défaut. |
| `EXIGER_2FA` | Activé par défaut. Garder la valeur `1` pour toute installation. |
| `AUTH_DESACTIVEE` | Désactivé par défaut. Réservé aux fixtures et essais sans mot de passe en boucle locale. |
| `CLOUDFLARE_JSD_HOST` | Hôte explicitement déclaré pour l’intégration CSP de Cloudflare. Vide par défaut. |
| `COFFRE_CLE`, `COFFRE_CLE_FICHIER` | Clé secrète du coffre ou fichier qui la contient. Si les deux manquent, le coffre utilise une clé locale générée. |
| `SECRETS_PRIVE_DIR` | Répertoire absolu facultatif de fichiers de secrets d’intégrations compatibles. |
| `MODULES_DESACTIVES` | Identifiants de modules séparés par des virgules. Vide par défaut. |
| `PRECHAUFFAGE_WIDGETS` | `1` active la passe pilote au démarrage. Désactivée par défaut. |
| `FICHIERS_RACINE` | Racine dédiée du service Fichiers. Laisser vide si aucun volume de fichiers n’est prévu. |
| `FICHIERS_ENVOI_MAX` | Taille maximale d’un envoi, en octets. 2 Gio par défaut. |
| `PARTAGE_URL_PUBLIQUE` | URL publique de base des liens de partage, facultative. |
| `PORTAIL_MEM_LIMIT` | Limite mémoire Compose, 512 Mio par défaut. |
| `NODE_BASE_IMAGE` | Argument de construction Docker. L’image Node Alpine et son empreinte sont documentées dans le Dockerfile. |
| `AVEC_APPLETV`, `AVEC_ATELIER3D`, `AVEC_PLAYSTATION` | Arguments de construction Docker, chacun à `1` par défaut. La valeur `0` retire le module et son installateur Python de l’image construite. |
| `TZ` | Fuseau IANA du processus Node si défini. Les intégrations qui utilisent leur propre fuseau gardent leurs conventions. |

La construction Docker sans cible explicite livre le relais go2rtc. La cible `sans-go2rtc` convient aux installations qui n’utilisent pas le relais embarqué, notamment au rôle public. Les trois arguments de sélection des modules s’appliquent aux deux cibles. `MODULES_DESACTIVES` règle la disponibilité à l’exécution et n’agit pas sur la taille de l’image construite.

Le pilote de préchauffage démarre après l’ouverture de l’écoute HTTP. Il lit au plus deux sources configurées par page, sur les deux premières pages utiles de chaque portée. Il réutilise les caches de lecture Plex, de disques et de certains widgets natifs Freebox, Synology et imprimante. Le rôle public ne prépare aucune source privée et les disques Synology y restent à la demande. Les profils et pages masquées par navigateur, ainsi que les cartes secondaires des piles, restent à la demande.

Deux collectes du pilote peuvent avancer en parallèle. Passé dix secondes, aucune nouvelle lecture n’est lancée par cette passe. Les cadences, les délais de reprise et les protections du cache s’appliquent aussi au pilote. Si un visiteur arrive avant la fin d’une collecte, la route ordinaire la partage. L’activation peut d’abord être vérifiée sur une instance de recette. Retirer la variable et redémarrer retourne au comportement par défaut.

## Services facultatifs

Les URL d’intégration se configurent côté serveur. Les paramètres du tableau sont absents par défaut, sauf indication d’un repli. Les mots de passe, clés, jetons et webhooks sont des secrets.

| Service | Variables et usage |
| --- | --- |
| Médias et téléchargements | `PLEX_URL` et `PLEX_TOKEN`, `KAVITA_URL` et `KAVITA_KEY`, `TAUTULLI_URL` et `TAUTULLI_API_KEY`, `GLUETUN_URL` et `GLUETUN_API_KEY`. Les clés et jetons de cette ligne ont une variante `_FILE`. |
| Services Arr | `PROWLARR_URL`, `SONARR_URL`, `RADARR_URL`, `SEERR_URL`, `POSTERIZARR_URL`, avec `_API_KEY` et `_API_KEY_FILE` pour le préfixe correspondant. |
| qBittorrent | `QBITTORRENT_URL`, `QBITTORRENT_USERNAME`, `QBITTORRENT_PASSWORD`, `QBITTORRENT_API_KEY` et leurs variantes `_FILE` pour les accès. Avec l’authentification WebUI, `QBITTORRENT_COOKIE_NAME` permet d’exiger le nom exact du cookie de session, notamment si un proxy renvoie d’autres cookies. |
| Dockhand | `DOCKHAND_URL`, `DOCKHAND_USERNAME`, `DOCKHAND_PASSWORD` pour le suivi des échéances et accès associés. |
| Freebox et réseau | `FREEBOX_URL`, `FREEBOX_APP_ID`, `FREEBOX_APP_TOKEN` et `FREEBOX_PLAYER_ADRESSE`, `FREEBOX_PLAYER_CODE` si la télécommande réseau est utilisée. `NETGEAR_URL` et `NETGEAR_PORTS_URL` indiquent le commutateur et son export de ports. `NETGEAR_PORT_AMONT_FREEBOX`, `RESEAU_ALIAS`, `RESEAU_FILAIRES_VIA_NETGEAR` et `RESEAU_PORTS_AGREGATION_NAS` sont des aides de câblage facultatives. |
| Imprimante | `IMPRIMANTE_URL` pour IPP et `HP_DESKJET_URL` pour le complément HP LEDM de la même imprimante. |
| NAS | `SYNOLOGY_URL`, `SYNOLOGY_DSM_URL` pour le lien direct au tableau de bord, `SYNOLOGY_NOM_TLS` pour vérifier un SAN DNS quand `SYNOLOGY_URL` utilise une IP, `SYNOLOGY_USERNAME`, `SYNOLOGY_PASSWORD` et leurs variantes `_FILE`. `SYNOLOGY_CERT_SHA256` est l’empreinte de certificat attendue. `SYNOLOGY_SAUVEGARDES_FUSEAU` concerne les horodatages de sauvegarde DSM. |
| Maison | `HUE_URL`, `HUE_APP_KEY`, `AIDOT_URL`, `AIDOT_USERNAME`, `AIDOT_PASSWORD`, `AIDOT_ADRESSES`, `AIDOT_COUNTRY` et `AIDOT_REGION`. `MAISON_GROUPES`, `MAISON_GROUPES_SANS_DEFAUT`, `MAISON_SCENES` et `ACTIVITE_APPAREILS` complètent la configuration. |
| Caméras | `CAMERA_<NOM>_URL` pour une source nommée, `CAMERA_<NOM>_RTSP` pour l’entrée privée, `GO2RTC_EMBARQUE`, `GO2RTC_URL` et `GO2RTC_PORT_LOCAL` pour le relais. Les URL contenant un accès privé doivent être protégées comme des secrets. |
| Apple Maison | `HOMEKIT_ADRESSE` (adresse macvlan réservée au pont HomeKit, vide par défaut : fonction désactivée), `HOMEKIT_PORT` et `HOMEKIT_PORT_SRTP`. Voir [Caméras dans Apple Maison](apple-maison.md). |
| Énergie | `MYELECTRICALDATA_CLIENT_ID` et `MYELECTRICALDATA_CLIENT_SECRET` pour MyElectricalData v2. `ENEDIS_PDL` est facultatif en v2. `MYELECTRICALDATA_TOKEN` figure dans le lecteur historique. `ENEDIS_PRIX_HC`, `ENEDIS_PRIX_HP`, `ENEDIS_ABONNEMENT` et `ENEDIS_HEURES_CREUSES` ajustent l’affichage du coût et des tarifs si renseignés. |
| Vigilance météo | `METEO_FRANCE_VIGILANCE_API_KEY`, `METEO_FRANCE_VIGILANCE_TOKEN`, `VIGILANCE_DEPARTEMENT`, `VIGILANCE_ZONE` et `VIGILANCE_NUTS`. La configuration d’origine correspond à Paris, département 75 et zone FR101. |
| PlayStation | `PSN_NPSSO` et, pour la configuration compatible, `PSN_CLIENT_ID`, `PSN_CLIENT_SECRET`, `PSN_REFRESH_TOKEN`. `PSNAWP_PYTHON` désigne l’interpréteur Python du module dans l’image. |
| Xbox | `XBOX_CLIENT_ID` si une application de liaison est configurée et `XBOX_LIAISON_REFRESH_TOKEN` pour la liaison avancée. |
| Apple TV | `APPLETV_ADRESSE`, `APPLETV_HOTE`, `APPLETV_COMPANION_PORT`, `APPLETV_COMPANION_CREDENTIALS`, `APPLETV_AIRPLAY_CREDENTIALS`, `APPLETV_RAOP_CREDENTIALS`, `APPLETV_IDENTIFIANT`, `APPLETV_IDENTIFIANTS`. Les paramètres de liaison sont privés. |
| Atelier 3D | `ATELIER3D_PYTHON`, `ATELIER3D_DONNEES`, `ANYCUBIC_CLIENT_FILE` et `ANYCUBIC_MQTT_DIR` définissent l’exécutable (Python 3.11 ou plus récent) et les emplacements du lecteur. `ANYCUBIC_APP_SECRET` est utilisé à l’intérieur du lecteur. |
| Supervision hôte | `SUPERVISION_ACTIVE` est désactivé par défaut. `SUPERVISION_RACINE` vaut `/lecture/supervision` si absente. `SUPERVISION_CONTENEURS`, `SUPERVISION_DISQUE`, `SUPERVISION_INTERFACE`, `SUPERVISION_MONTAGES`, `SUPERVISION_SERVICES`, `SUPERVISION_VOLUME`, `DISQUES_SYS` complètent les sondes. `DOCKER_SOCKET` désigne la socket Unix du proxy de lecture. `DOCKER_PROXY_PARTAGE=1` permet de réutiliser un proxy existant après contrôle actif de son filtrage. `IPORTAIL_DOCKER_AMONT=tcp://nom-du-service:2375` fait relayer le lecteur interne vers un socket-proxy joint par le réseau, sans socket du moteur montée ([guide](installation.md#brancher-iportail-sur-un-socket-proxy-existant-installations-de-type-deployrr)). |
| Tunnel Cloudflare | `CLOUDFLARED_ACCOUNT_ID`, `CLOUDFLARED_TUNNEL_ID` et `CLOUDFLARED_TOKEN` configurent le widget et la sonde du tunnel. Le jeton d’API peut aussi être fourni par `CLOUDFLARED_TOKEN_FILE` ou par le fichier `cloudflared-token` dans `SECRETS_PRIVE_DIR`. Le widget utilise `https://api.cloudflare.com`. |
| Supervision externe | `CLOUDFLARE_URL`, `SAUVEGARDE_PORTAIL_MAX_JOURS` et `SAUVEGARDE_SYNOLOGY_MAX_JOURS` configurent les sondes correspondantes. |
| Notifications | `DISCORD_WEBHOOK` et `DISCORD_WEBHOOK_FILE` désignent la destination générale. Les préfixes `SUPERVISION_WEBHOOK_NEXUS`, `SUPERVISION_WEBHOOK_NEXUS_LOGS`, `SUPERVISION_WEBHOOK_SYNOLOGY` et `SUPERVISION_WEBHOOK_SYNOLOGY_LOGS` désignent les canaux historiques de supervision. Les canaux compatibles acceptent un suffixe `_FILE` et un libellé `_NOM`. |

`PATH` est une variable système héritée par certains lecteurs. Les recettes locales ont leurs propres paramètres, par exemple `PLAYWRIGHT_MODULE` pour charger Playwright et `CHROMIUM_BIN` pour choisir le binaire du banc Chromium.

## Autres noms lus par le service

- `GLUETUN_API_KEY_FILE` est lu dans [`server/prive/sources/vpn.js`](../server/prive/sources/vpn.js).
- `KAVITA_KEY_FILE` est lu dans [`server/medias/kavita.js`](../server/medias/kavita.js).
- `PLEX_TOKEN_FILE` est lu dans [`server/medias/plex.js`](../server/medias/plex.js).
- `QBITTORRENT_API_KEY_FILE` est lu dans [`server/prive/sources/qbittorrent.js`](../server/prive/sources/qbittorrent.js).
- `RADARR_API_KEY` est lu dans [`server/sources/sorties.js`](../server/sources/sorties.js).
- `RADARR_API_KEY_FILE` est lu dans [`server/sources/sorties.js`](../server/sources/sorties.js).
- `SONARR_API_KEY` est lu dans [`server/sources/sorties.js`](../server/sources/sorties.js).
- `SONARR_API_KEY_FILE` est lu dans [`server/sources/sorties.js`](../server/sources/sorties.js).
- `SYNOLOGY_PASSWORD_FILE` est lu dans [`server/prive/sources/sauvegardes.js`](../server/prive/sources/sauvegardes.js).
- `SYNOLOGY_USERNAME_FILE` est lu dans [`server/prive/sources/sauvegardes.js`](../server/prive/sources/sauvegardes.js).
- `TAUTULLI_API_KEY_FILE` est lu dans [`server/prive/sources/echeances.js`](../server/prive/sources/echeances.js).

## Destinations des services privés

Pour les intégrations natives à adresse configurable, déclarer l’adresse en configuration serveur avec sa variable `*_URL`. Pour autoriser sa saisie dans Réglages, ajouter au besoin la liste d’origines exactes dans `*_URL_ORIGINES`, par exemple `SONARR_URL_ORIGINES=http://sonarr:8989`. La liste contient le protocole, l’hôte et le port. Elle ne contient ni clé ni mot de passe. Pour une installation existante, déclarer les origines de ses accès avant la mise à jour. Pour les caméras, utiliser `CAMERA_<NOM>_RTSP` ou `CAMERA_<NOM>_RTSP_ORIGINES`.

Les clients résolvent et contrôlent les adresses avant d’ouvrir les connexions. Les noms LAN déclarés côté serveur restent utilisables. Pour un pont Hue dont le certificat est signé par une autorité privée, fournir cette autorité dans `HUE_CA_FICHIER`. Si le pont est joint par IP, renseigner dans `HUE_NOM_TLS` le nom certifié du pont. `HUE_CERT_SHA256` permet d’approuver explicitement un certificat individuel et prend alors la priorité. La procédure figure dans le [guide d’installation](installation.md#pont-philips-hue-en-https). Pour DSM joint par IP, `SYNOLOGY_NOM_TLS` fournit uniquement le nom à comparer au certificat : la chaîne reste vérifiée par les autorités de confiance du conteneur. `SYNOLOGY_CERT_SHA256` permet aussi d’épingler un certificat individuel. N’inventer ni nom ni empreinte : utiliser le SAN réellement présent dans le certificat du NAS. Ce réglage serveur ne change pas le lien DSM ouvert directement dans le navigateur (`SYNOLOGY_DSM_URL`), qui doit lui-même résoudre vers le NAS et correspondre au certificat. Réserver les flux RTSP sans TLS au réseau des caméras.
