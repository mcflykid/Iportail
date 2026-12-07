# Iportail

Iportail est un portail web personnel en français. Personnalisez votre accueil avec des widgets et des raccourcis, consultez vos prochaines sorties et retrouvez vos services dans des applications intégrées.

Il s’installe sur votre serveur avec Docker et sépare deux espaces : une page publique en lecture seule, à partager, et un portail privé protégé par un compte administrateur.

> **État du projet** : en développement actif (versions 0.x). Les mises à jour peuvent encore changer l’interface ou les réglages. Sauvegardez vos données avant de mettre à jour. [Sauvegarder le volume](docs/sauvegarde-volume.md)

## Installation

Il faut Docker Engine et Docker Compose 2.24.4 ou plus récent.

1. Créez un dossier dédié et enregistrez-y ce fichier sous le nom `compose.yaml`. Il contient le portail et son gardien Docker. [Télécharger compose.yaml](https://github.com/mcflykid/Iportail/releases/latest/download/compose.yaml)

   ```yaml
   services:
     portail:
       restart: unless-stopped
       image: ghcr.io/mcflykid/iportail:0.2.42
       mem_limit: ${PORTAIL_MEM_LIMIT:-512m}
       env_file:
         - path: ./iportail.env
           required: false
       ports:
         - "127.0.0.1:${PORTAIL_PORT_ADMIN:-8081}:8081"
       environment:
         DOCKER_SOCKET: /docker-lecture/proxy.sock
         ROLE: unique
         NODE_ENV: production
         DATA_DIR: /donnees
         PORT_ADMIN: "8081"
         HOTES_ADMIN: "localhost:${PORTAIL_PORT_ADMIN:-8081},127.0.0.1:${PORTAIL_PORT_ADMIN:-8081}"
         EXIGER_2FA: "1"
         ATELIER3D_COMMANDES: ${ATELIER3D_COMMANDES:-0}
       volumes:
         - donnees-portail:/donnees
         - docker-lecture:/docker-lecture:ro
     proxy-docker:
       restart: unless-stopped
       image: ghcr.io/mcflykid/iportail:0.2.42
       command: ["node", "server/docker-proxy.js"]
       # Démarre en root pour lire le groupe de la socket, puis passe en 1000:1000 avant toute lecture (server/docker-proxy.js).
       user: "0:0"
       network_mode: none
       read_only: true
       cap_drop:
         - ALL
       cap_add:
         - SETUID
         - SETGID
       security_opt:
         - no-new-privileges:true
       healthcheck:
         test:
           - CMD
           - node
           - -e
           - "if (process.getuid() === 0) { process.setgroups([]); process.setgid(1000); process.setuid(1000) } require('node:net').connect('/docker-lecture/proxy.sock').once('connect', () => process.exit(0)).once('error', () => process.exit(1))"
         interval: 10s
         timeout: 3s
         retries: 3
       volumes:
         - type: bind
           source: /var/run/docker.sock
           target: /docker-moteur/docker.sock
           read_only: true
           bind:
             create_host_path: false
         - docker-lecture:/docker-lecture
   volumes:
     donnees-portail:
     docker-lecture:
   ```

2. Dans ce dossier, démarrez Iportail.

   ```sh
   docker compose up -d
   ```

3. Sur l’ordinateur qui exécute Docker, ouvrez `http://localhost:8081/admin/`. Récupérez le code d’installation dans le journal du conteneur (ligne `installation_code`), puis suivez l’assistant pour créer votre compte administrateur.

   ```sh
   docker compose logs portail
   ```

Le guide d’installation couvre aussi l’import d’un coffre existant et l’accès à distance. [Guide d’installation](docs/installation.md)

## Options

L’état des conteneurs fonctionne dès l’installation, sans réglage. La lecture de Docker passe par un petit conteneur séparé, le gardien `proxy-docker` : la socket Docker donne le contrôle total du serveur, donc Iportail, exposé sur le Web, ne la reçoit jamais. Le gardien n’a ni réseau ni écriture, ne transmet que quatre lectures filtrées et ne garde aucun droit d’administrateur après son démarrage.

Les options avancées s’ajoutent sans modifier `compose.yaml` : téléchargez les fichiers complémentaires de la version, copiez `iportail.env.exemple` en `.env`, renseignez la variable de l’option, puis relancez `docker compose up -d`.

```sh
for f in compose.domaine.yaml compose.reseau-media.yaml compose.supervision-hote.yaml compose.fichiers.yaml iportail.env.exemple; do curl -fsSLO "https://github.com/mcflykid/Iportail/releases/latest/download/$f"; done
cp iportail.env.exemple .env
```

| Option | Variable dans `.env` | Guide |
| --- | --- | --- |
| Domaine HTTPS | `IPORTAIL_DOMAINE` | [Domaine HTTPS](docs/installation.md#installer-avec-un-domaine-https) |
| Réseau Docker existant | `IPORTAIL_RESEAU_MEDIA` | [Réseau média](docs/installation.md#réinstaller-avec-un-réseau-média-existant) |
| Mesures de l’hôte Linux | `IPORTAIL_MESURES_HOTE=1` | [Mesures de l’hôte](docs/installation.md#lire-les-mesures-de-lhôte-linux) |
| Dossier partagé de Fichiers | `IPORTAIL_DOSSIER_FICHIERS` | [App Fichiers](docs/installation.md#raccorder-le-dossier-de-lapp-fichiers) |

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

## Contribuer

Les signalements de bug et les propositions passent par les [issues](https://github.com/mcflykid/Iportail/issues/new/choose), avec des données fictives uniquement. Pour une contribution au code, lisez d’abord [AGENTS.md](AGENTS.md) et le [guide de travail](docs/travail-et-reprise.md) : un lot de corrections liées par PR, les tests Node verts (`npm test`), et aucune donnée réelle, adresse ou secret dans le dépôt.

## Licence

Iportail est distribué sous la licence [GNU AGPL-3.0](LICENSE) ou toute version ultérieure. Vous pouvez l’utiliser, l’étudier, le modifier et le redistribuer. Toute version modifiée, y compris proposée en ligne à d’autres personnes, doit rester disponible sous la même licence avec son code source.

Les composants tiers conservent leur propre licence, indiquée à côté de leur code (par exemple `modules/atelier3d/`, `licences/` et `assets/`). Les logos des services restent la propriété de leurs titulaires.
