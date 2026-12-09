# Iportail

[![Image de développement](https://github.com/mcflykid/Iportail/actions/workflows/developpement.yml/badge.svg?branch=main)](https://github.com/mcflykid/Iportail/actions/workflows/developpement.yml)
[![Dernière version](https://img.shields.io/github/v/release/mcflykid/Iportail?label=version)](https://github.com/mcflykid/Iportail/releases/latest)
[![Licence AGPL-3.0 ou ultérieure](https://img.shields.io/github/license/mcflykid/Iportail)](LICENSE)

Iportail est un portail web personnel en français. Personnalisez votre accueil avec des widgets et des raccourcis, consultez vos prochaines sorties et retrouvez vos services dans des applications intégrées.

Il s’installe sur votre serveur avec Docker et sépare deux espaces : une page publique en lecture seule, à partager, et un portail privé protégé par un compte administrateur.

> **État du projet** : en développement actif (versions 0.x). Les mises à jour peuvent encore changer l’interface ou les réglages. Sauvegardez vos données avant de mettre à jour. [Sauvegarder le volume](docs/sauvegarde-volume.md)

## Installation pas à pas

Comptez quelques minutes. Il vous faut :

- une machine allumée avec **Docker Engine** et **Docker Compose 2.24.4 ou plus récent** (serveur Linux, NAS ou ordinateur avec Docker Desktop). Vérifiez avec `docker compose version` ;
- une application de codes à 6 chiffres sur votre téléphone (second facteur, obligatoire) ;
- rien d’autre : ni compte chez nous, ni clé, ni variable à remplir.

### 1. Créer un dossier et y placer `compose.yaml`

```sh
mkdir iportail
cd iportail
curl -fsSLO https://github.com/mcflykid/Iportail/releases/latest/download/compose.yaml
```

Ou [téléchargez compose.yaml](https://github.com/mcflykid/Iportail/releases/latest/download/compose.yaml) avec votre navigateur. Le fichier est abondamment commenté. Voici ce qu’il contient, sans les commentaires :

<details>
<summary>Afficher compose.yaml</summary>

```yaml
services:
  portail:
    image: ghcr.io/mcflykid/iportail:0.2.42
    init: true

    mem_limit: ${PORTAIL_MEM_LIMIT:-512m}

    user: "0:0"
    read_only: true
    cap_drop:
      - ALL
    cap_add:
      - SETUID
      - SETGID
    security_opt:
      - no-new-privileges:true
    tmpfs:
      - /tmp:size=256m
      - /run/iportail-docker:size=1m,uid=1001,gid=1002,mode=0750

    restart: unless-stopped

    logging:
      driver: local
      options:
        max-size: "20m"
        max-file: "5"

    ports:
      - "127.0.0.1:${PORTAIL_PORT_ADMIN:-8081}:8081"

    volumes:
      - donnees-portail:/donnees
      - type: bind
        source: /var/run/docker.sock
        target: /iportail-moteur/docker.sock
        read_only: true
        bind:
          create_host_path: false

    env_file:
      - path: ./iportail.env
        required: false
    environment:
      ROLE: unique
      NODE_ENV: production
      DATA_DIR: /donnees
      PORT_ADMIN: "8081"
      HOTES_ADMIN: "localhost:${PORTAIL_PORT_ADMIN:-8081},127.0.0.1:${PORTAIL_PORT_ADMIN:-8081}"
      EXIGER_2FA: "1"
      ATELIER3D_COMMANDES: ${ATELIER3D_COMMANDES:-0}

    healthcheck:
      test: ["CMD", "node", "server/sante.js"]
      interval: 30s
      timeout: 5s
      retries: 3
      start_period: 10s

volumes:
  donnees-portail:
```

</details>

### 2. Démarrer

```sh
docker compose up -d
docker compose ps
```

Au bout de quelques secondes, l’état affiché doit être `healthy`.

### 3. Lire le code d’installation

```sh
docker compose logs portail
```

Repérez la ligne `installation_code` et gardez le code pour l’étape suivante.

### 4. Créer votre compte

Sur la machine qui exécute Docker, ouvrez `http://localhost:8081/admin/` et suivez l’assistant : code d’installation, compte administrateur, puis second facteur. Pour reprendre les réglages d’une autre installation, l’assistant permet d’[importer un coffre](docs/installation.md#réinstaller-depuis-un-export-du-coffre).

Par sécurité, le port n’est ouvert **que sur cette machine** : un autre ordinateur ou un téléphone ne peut pas s’y connecter. Pour un accès à distance, activez l’option [domaine HTTPS](docs/installation.md#installer-avec-un-domaine-https).

### 5. Entretenir

- **Mettre à jour** : [sauvegardez le volume](docs/sauvegarde-volume.md), remplacez `compose.yaml` (et vos fichiers d’options) par ceux de la nouvelle version dans le même dossier, puis `docker compose up -d`. Si vous gardez votre propre `compose.yaml`, reprenez au moins `user: "0:0"` et la ligne tmpfs `/run/iportail-docker:size=1m,uid=1001,gid=1002,mode=0750` de celui de la version.
- **Arrêter** : `docker compose down` (vos données restent). N’ajoutez jamais `-v`, qui les efface.

## Options

L’état des conteneurs Docker fonctionne dès l’installation. La socket Docker donne le contrôle total du serveur : dans le conteneur, seul un petit processus séparé, sous son propre compte, peut l’ouvrir. La partie d’Iportail exposée sur le Web tourne sous un autre compte et ne reçoit que quatre lectures filtrées. Pour vous en passer, retirez du `compose.yaml` les lignes de la socket Docker.

Les options ci-dessous sont facultatives et s’ajoutent sans modifier `compose.yaml`. Dans le même dossier, téléchargez les fichiers complémentaires :

```sh
for f in compose.docker-amont.yaml compose.domaine.yaml compose.reseau-media.yaml compose.supervision-hote.yaml compose.smart.yaml compose.fichiers.yaml compose.homekit.yaml iportail.env.exemple; do curl -fsSLO "https://github.com/mcflykid/Iportail/releases/latest/download/$f"; done
cp iportail.env.exemple .env
```

La copie en `.env` ne se fait qu’une fois : elle écraserait vos réglages. Renseignez la ligne de l’option voulue dans `.env`, vérifiez avec `docker compose config --quiet`, puis relancez `docker compose up -d`. Pour retirer une option, videz sa variable et relancez. Les exemples sont fictifs : mettez vos valeurs.

| Option | À quoi elle sert | Fichier | À écrire dans `.env` | Guide |
| --- | --- | --- | --- | --- |
| Domaine HTTPS | Accéder à Iportail à distance, avec un certificat automatique. Ports 80 et 443 libres, Docker Engine 28 ou plus récent. | `compose.domaine.yaml` | `IPORTAIL_DOMAINE=portail.example.test` | [Domaine HTTPS](docs/installation.md#installer-avec-un-domaine-https) |
| Réseau média | Joindre vos services déjà dans un réseau Docker. | `compose.reseau-media.yaml` | `IPORTAIL_RESEAU_MEDIA=reseau-media` | [Réseau média](docs/installation.md#réinstaller-avec-un-réseau-média-existant) |
| Supervision de l’hôte | Processeur, mémoire, réseau et disques du serveur (Linux). | `compose.supervision-hote.yaml` | `IPORTAIL_MESURES_HOTE=1` | [Mesures de l’hôte](docs/installation.md#lire-les-mesures-de-lhôte-linux) |
| Santé SMART | État SMART des disques dans l’app Serveur, à la manière de Scrutiny (Linux). | `compose.smart.yaml` | `IPORTAIL_SMART=1`, puis vos disques dans le fichier | [Santé SMART](docs/installation.md#lire-la-santé-smart-des-disques) |
| Fichiers | Ouvrir un dossier du serveur dans l’app Fichiers. | `compose.fichiers.yaml` | `IPORTAIL_DOSSIER_FICHIERS=/chemin/vers/partage` | [App Fichiers](docs/installation.md#raccorder-le-dossier-de-lapp-fichiers) |
| Apple Maison (HomeKit) | Voir vos caméras dans l’app Maison (Linux). | `compose.homekit.yaml` | `IPORTAIL_HOMEKIT_ADRESSE` (adresse libre) et `IPORTAIL_HOMEKIT_SOUS_RESEAU` (`192.168.X.0/24`) | [Apple Maison](docs/apple-maison.md#réseau-macvlan) |
| Proxy de socket existant | Lire Docker par le socket-proxy déjà en place (type Deployrr), sans monter la socket du moteur. | `compose.docker-amont.yaml` | `IPORTAIL_DOCKER_AMONT=tcp://socket-proxy:2375` et `IPORTAIL_DOCKER_RESEAU` (réseau du proxy) | [Socket-proxy existant](docs/installation.md#brancher-iportail-sur-un-socket-proxy-existant-installations-de-type-deployrr) |

Un autre profil HTTPS avec Caddy existe pour qui part d’un clone du dépôt : [Profil HTTPS](docs/installation.md#profil-https-avec-caddy).

## Versions et canaux

| Canal | Image Docker | Pour qui |
| --- | --- | --- |
| Stable | `ghcr.io/mcflykid/iportail:X.Y.Z` (et `latest`) | Toute installation durable. Chaque version publiée a ses notes sur la page [Releases](https://github.com/mcflykid/Iportail/releases). |
| Développement | `ghcr.io/mcflykid/iportail:dev-<révision>` | Essais avant publication. Reconstruite à chaque intégration sur `main`, sans garantie. |

Épinglez toujours une version précise plutôt qu’une étiquette mobile. [Canaux Docker](docs/canaux-docker.md)

## Iportail en images

Captures d’une instance de démonstration, avec des données inventées (ville, titres, conteneurs). Elles se refont avec `node outils/captures-readme.mjs`.

![Accueil sur bureau en clair : horloge, météo, prochaines sorties, état des conteneurs Docker et raccourcis des apps](docs/images/accueil-bureau-clair.webp)

![Accueil sur bureau en sombre, avec les mêmes widgets](docs/images/accueil-bureau-sombre.webp)

![Calendrier sur tablette en clair, vue Mois avec les sorties à venir](docs/images/calendrier-tablette-clair.webp)

![Réglages sur tablette en sombre, rubrique Apparence](docs/images/reglages-tablette-sombre.webp)

<p>
  <img src="docs/images/accueil-telephone-sombre.webp" width="260" alt="Accueil sur téléphone en sombre, widgets empilés sur une colonne">
  <img src="docs/images/appstore-telephone-clair.webp" width="260" alt="App Store sur téléphone en clair, avec le guide à la une et le catalogue des apps">
</p>

[Crédits et références d’interface](docs/credits-interface.md)

## Documentation

- [Installation](docs/installation.md) et [variables d’environnement](docs/variables-environnement.md)
- [Sauvegarde](docs/sauvegarde-volume.md) et [migration du volume](docs/migration-volume.md)
- [Catalogue d’apps](docs/catalogue-apps.md) et [réglages](docs/reglages.md)
- [Décisions de conception](docs/DECISIONS.md)
- [Index de toute la documentation](docs/README.md)

## Contribuer

Les signalements de bug et les propositions passent par les [issues](https://github.com/mcflykid/Iportail/issues/new/choose), avec des données fictives uniquement. Une faille de sécurité se signale en privé : voir [SECURITY.md](SECURITY.md). Pour une contribution au code, lisez d’abord [CONTRIBUTING.md](CONTRIBUTING.md), [AGENTS.md](AGENTS.md) et le [guide de travail](docs/travail-et-reprise.md) : un lot de corrections liées par PR, les tests Node verts (`npm test`), et aucune donnée réelle, adresse ou secret dans le dépôt.

## Licence

Iportail est distribué sous la licence [GNU AGPL-3.0](LICENSE) ou toute version ultérieure. Vous pouvez l’utiliser, l’étudier, le modifier et le redistribuer. Toute version modifiée, y compris proposée en ligne à d’autres personnes, doit rester disponible sous la même licence avec son code source.

Les composants tiers conservent leur propre licence, indiquée à côté de leur code (par exemple `modules/atelier3d/`, `licences/` et `assets/`). Les logos des services restent la propriété de leurs titulaires.
