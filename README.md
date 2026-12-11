# Iportail

[![Image de développement](https://github.com/mcflykid/Iportail/actions/workflows/developpement.yml/badge.svg?branch=main)](https://github.com/mcflykid/Iportail/actions/workflows/developpement.yml)
[![Dernière version](https://img.shields.io/github/v/release/mcflykid/Iportail?label=version)](https://github.com/mcflykid/Iportail/releases/latest)
[![Licence AGPL-3.0 ou ultérieure](https://img.shields.io/github/license/mcflykid/Iportail)](LICENSE)

Iportail est un tableau de bord web en français que vous installez chez vous pour retrouver vos services, lire vos actualités et surveiller votre serveur au même endroit.

## Ce qu’Iportail remplace

L’installation de base réunit ces usages dans un seul conteneur Docker.

| Vous voulez… | Dans Iportail |
| --- | --- |
| Un accueil comme Homepage ou Homarr | Placez vos raccourcis et vos widgets (météo, agenda, état des services) sur un accueil personnalisable. |
| Un lecteur comme FreshRSS | Abonnez-vous à des flux RSS ou Atom et lisez leurs articles dans Actualités. |
| Un suivi du serveur comme Beszel | Consultez l’état des conteneurs Docker et, avec l’option Linux, l’utilisation du processeur, de la mémoire et des disques. |
| Des commandes comme dans Home Assistant | Pilotez vos lumières compatibles et vos scènes. Sur Linux, ajoutez des caméras RTSP compatibles à Apple Maison via HomeKit. |
| Un gestionnaire comme FileBrowser | Gérez les fichiers d’un dossier du serveur et partagez-les par lien. |

[Installer Iportail](#installation-pas-à-pas) · [Voir les apps](#apps-livrées) · [Sauvegarder et mettre à jour](#sauvegarde-et-mises-à-jour)

<!-- captures à ajouter -->

## Apps livrées

L’App Store présente les apps fournies avec Iportail. Certaines demandent de relier un appareil, un compte ou un service dans les réglages. [Catalogue et prérequis](docs/catalogue-apps.md)

### Au quotidien

- **Actualités** pour lire vos flux et garder des articles en favoris.
- **Calendrier** pour consulter votre agenda par jour, semaine ou mois.
- **Météo** pour consulter les prévisions et la vigilance de votre localité.
- **Horloge** pour afficher l’heure dans plusieurs villes ou lancer un minuteur ou un chronomètre.
- **Notifications** pour retrouver et filtrer les alertes du serveur des sept derniers jours.

### Maison, réseau et appareils

- **Maison** pour commander vos lumières, retrouver vos caméras et suivre la consommation du foyer.
- **Serveur** pour surveiller les ressources, les disques et les services de votre machine.
- **Synology** pour vérifier la santé d’un NAS, de ses disques et de ses paquets.
- **Freebox** pour consulter le Wi-Fi et les appareils connectés à votre box.
- **AirVPN** pour consulter l’état du VPN, les sessions et les informations de l’abonnement.
- **Atelier 3D** pour suivre vos impressions 3D et gérer vos fiches de filament.

### Musique, télévision et jeux

- **Musique** pour parcourir et écouter la bibliothèque musicale de votre serveur Plex.
- **Apple TV** pour utiliser une télécommande et voir l’état de l’appareil sur le réseau local.
- **PlayStation** pour retrouver votre profil, vos amis et l’activité de votre console.
- **Xbox** pour retrouver votre profil et votre activité de jeu.

### Fichiers et aide

- **Fichiers** pour envoyer, déplacer et partager les fichiers du dossier relié à Iportail.
- **App Store** pour découvrir, activer et ouvrir les apps du portail.
- **Guide Iportail** (en option) pour apprendre à organiser l’accueil, les raccourcis et les widgets.
- **Imprimante** (en option) pour consulter l’état et le niveau d’encre d’une imprimante HP configurée.

## Points forts

- **Un style inspiré d’iPadOS 26.** Un Dock, des widgets aux surfaces translucides et des thèmes clair et sombre.
- **Double authentification et page publique en lecture seule.** Pour vous connecter, utilisez votre mot de passe et un code à six chiffres. Les visiteurs voient les widgets et raccourcis que vous choisissez de publier.
- **Une installation Docker sans mode privilégié.** Le portail web tourne sous un compte sans privilèges et le système de fichiers du conteneur est en lecture seule, avec des emplacements dédiés pour les données et les fichiers temporaires.
- **Docker en lecture seule depuis le portail.** Un processus séparé filtre les demandes et transmet uniquement des informations sur les conteneurs et les images. [Fonctionnement et désactivation de la lecture de Docker](docs/installation.md#lecture-de-docker)
- **Un coffre exportable.** Transférez les réglages du coffre et les accès à vos services vers une autre installation avec un fichier chiffré protégé par une phrase de passe. [Exporter et réimporter le coffre](docs/installation.md#réinstaller-depuis-un-export-du-coffre)

## Installation pas à pas

- **Un serveur Linux, un NAS compatible ou un ordinateur avec Docker Desktop.** Il faut Docker Engine et Docker Compose 2.24.4 ou plus récent. Vérifiez la version de Compose avec `docker compose version`. [Installer Docker](https://docs.docker.com/get-docker/)
- **Une application d’authentification sur votre téléphone.** Elle génère les codes à six chiffres pour vous connecter.

Pour l’installation de base, vous téléchargez un seul fichier. Aucun compte GitHub ni fichier de réglages à remplir.

### 1. Télécharger le fichier d’installation

Ouvrez un terminal sur la machine qui fait tourner Docker, puis copiez ces trois lignes.

```sh
mkdir iportail
cd iportail
curl -fsSLO https://github.com/mcflykid/Iportail/releases/latest/download/compose.yaml
```

Vous pouvez aussi créer le dossier `iportail`, y enregistrer le fichier et ouvrir un terminal dans ce dossier. [Télécharger compose.yaml](https://github.com/mcflykid/Iportail/releases/latest/download/compose.yaml)

<details>
<summary>Voir le contenu de compose.yaml pour la version 0.2.43</summary>

```yaml
services:
  portail:
    image: ghcr.io/mcflykid/iportail:0.2.43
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

### 2. Démarrer Iportail

Dans le même terminal, lancez ces commandes.

```sh
docker compose up -d
docker compose ps
```

Attendez quelques secondes, puis relancez `docker compose ps` si nécessaire. L’état du service `portail` doit afficher `healthy`.

### 3. Récupérer le code d’installation

```sh
docker compose logs portail
```

Repérez `installation_code` dans le journal. Ce code temporaire ouvre l’assistant de création de compte.

### 4. Créer le compte administrateur

1. Sur la machine qui exécute Docker, ouvrez `http://localhost:8081/admin/` dans le navigateur.
2. Saisissez le code d’installation. Choisissez un nom d’utilisateur, puis saisissez et confirmez un mot de passe d’au moins 12 caractères.
3. Ajoutez la clé fournie par l’assistant à votre application d’authentification, puis saisissez le code à six chiffres qu’elle affiche. Gardez les codes de secours en lieu sûr.
4. Retournez à l’accueil, ouvrez **Réglages** et sélectionnez **Visiteur** pour vous connecter.

Le port d’administration est publié sur l’adresse locale de la machine. Pour accéder à Iportail depuis un autre appareil, suivez le guide du [domaine HTTPS](docs/installation.md#installer-avec-un-domaine-https). Pour reprendre les réglages d’une autre instance, utilisez [l’import du coffre](docs/installation.md#réinstaller-depuis-un-export-du-coffre).

## Options

Vous pouvez ajouter ces options après l’installation de base. Depuis le dossier `iportail`, téléchargez les fichiers complémentaires. Exécutez la dernière ligne une seule fois, si vous n’avez pas encore de fichier `.env`.

```sh
for f in compose.docker-amont.yaml compose.domaine.yaml compose.reseau-media.yaml compose.supervision-hote.yaml compose.smart.yaml compose.fichiers.yaml compose.homekit.yaml iportail.env.exemple; do curl -fsSLO "https://github.com/mcflykid/Iportail/releases/latest/download/$f"; done
cp iportail.env.exemple .env
```

Renseignez dans `.env` la variable de l’option voulue, selon le guide correspondant. Vérifiez la configuration avec `docker compose config --quiet`, puis appliquez-la avec `docker compose up -d`. Pour désactiver une option, videz sa variable d’activation et relancez Iportail avec la même commande.

| Si vous voulez… | Guide |
| --- | --- |
| Ouvrir Iportail depuis un autre appareil avec un domaine et un certificat HTTPS (ports 80 et 443 libres, Docker Engine 28 ou plus récent) | [Domaine HTTPS](docs/installation.md#installer-avec-un-domaine-https) |
| Relier des services sur un autre réseau Docker | [Réseau média](docs/installation.md#réinstaller-avec-un-réseau-média-existant) |
| Mesurer le processeur, la mémoire, le réseau et les disques du serveur Linux | [Mesures de l’hôte](docs/installation.md#lire-les-mesures-de-lhôte-linux) |
| Vérifier la santé SMART des disques sur Linux | [Santé des disques](docs/installation.md#lire-la-santé-smart-des-disques) |
| Donner à l’app Fichiers accès à un dossier du serveur | [Dossier partagé](docs/installation.md#raccorder-le-dossier-de-lapp-fichiers) |
| Afficher des caméras dans l’app Maison d’Apple (sur un hôte Linux) | [HomeKit](docs/apple-maison.md#réseau-macvlan) |
| Passer par un proxy Docker déjà installé | [Proxy Docker existant](docs/installation.md#brancher-iportail-sur-un-socket-proxy-existant-installations-de-type-deployrr) |

## Sauvegarde et mises à jour

- **Sauvegarder.** Le volume Docker `donnees-portail` contient votre compte et les données du portail. Faites une sauvegarde chiffrée avant une mise à jour. Si vous avez relié un dossier à l’app Fichiers, sauvegardez-le séparément. [Sauvegarder le volume](docs/sauvegarde-volume.md)
- **Mettre à jour.** Remplacez `compose.yaml` et les fichiers d’options utilisés par ceux de la nouvelle version, dans le même dossier. Gardez votre `.env`, vérifiez les changements du guide et lancez `docker compose up -d`. Si vous maintenez votre propre Compose, reprenez au moins `user: "0:0"` et la ligne tmpfs `/run/iportail-docker:size=1m,uid=1001,gid=1002,mode=0750` du fichier de la version. [Mettre à jour la configuration](docs/installation.md#activer-une-option)
- **Revenir en arrière.** Redémarrez l’image d’origine avec une copie restaurée du volume d’avant la mise à jour. [Restaurer le volume et reprendre avec l’image d’origine](docs/sauvegarde-volume.md#restaurer-et-reprendre-avec-limage-dorigine)
- **Arrêter Iportail.** `docker compose down` conserve vos données. L’option `-v` efface le volume.

Utilisez le fichier d’une version stable publiée pour votre installation. Le canal développement sert à essayer les changements avant leur publication. [Canaux Docker](docs/canaux-docker.md) · [Versions publiées](https://github.com/mcflykid/Iportail/releases)

## Pour aller plus loin

[Guide pour débutants](docs/debutant.md) · [Documentation](docs/README.md) · [Notes de version](CHANGELOG.md)

## Licence, crédits et contribution

Iportail est distribué sous [GNU AGPL-3.0 ou ultérieure](LICENSE). Les composants tiers gardent leur propre licence. [Crédits et références de l’interface](docs/credits-interface.md)

Pour signaler un problème ou proposer une amélioration, utilisez des données fictives. [Ouvrir une issue](https://github.com/mcflykid/Iportail/issues/new/choose) · [Guide de contribution](CONTRIBUTING.md) · [Signaler une faille en privé](SECURITY.md)
