# Iportail

Iportail est un portail web personnel en français. Personnalisez votre accueil avec des widgets et des raccourcis, consultez vos prochaines sorties et retrouvez vos services dans des applications intégrées.

Il s’installe sur votre serveur avec Docker et sépare deux espaces : une page publique en lecture seule, à partager, et un portail privé protégé par un compte administrateur.

> **État du projet** : en développement actif (versions 0.x). Les mises à jour peuvent encore changer l’interface ou les réglages. Sauvegardez vos données avant de mettre à jour. [Sauvegarder le volume](docs/sauvegarde-volume.md)

## Installation

1. Téléchargez le fichier `compose.yaml` de la dernière version stable et placez-le dans un dossier dédié. [Télécharger compose.yaml](https://github.com/mcflykid/Iportail/releases/latest/download/compose.yaml)
2. Dans ce dossier, démarrez Iportail avec Docker Compose.

   ```sh
   docker compose up -d
   ```

3. Sur l’ordinateur qui exécute Docker, ouvrez `http://localhost:8081/admin/`. Récupérez le code d’installation dans le journal du conteneur (ligne `installation_code`), puis suivez l’assistant pour créer votre compte administrateur.

   ```sh
   docker compose logs portail
   ```

Le guide d’installation couvre aussi l’import d’un coffre existant et l’accès à distance. [Guide d’installation](docs/installation.md)

## Versions et canaux

| Canal | Image Docker | Pour qui |
| --- | --- | --- |
| Stable | `ghcr.io/mcflykid/iportail:X.Y.Z` (et `latest`) | Toute installation durable. Chaque version publiée a ses notes sur la page [Releases](https://github.com/mcflykid/Iportail/releases). |
| Développement | `ghcr.io/mcflykid/iportail:dev-<révision>` | Essais avant publication. Reconstruite à chaque intégration sur `main`, sans garantie. |

Épinglez toujours une version précise plutôt qu’une étiquette mobile. [Canaux Docker](docs/canaux-docker.md)

## Iportail en images

Les trois captures montrent une instance de démonstration en fonctionnement avec des données fictives.

![Accueil sur tablette avec les widgets Horloge, Météo et Prochaines sorties et les raccourcis des apps](docs/captures/presentation/accueil-tablette.webp)

![Calendrier sur tablette en mode sombre, ouvert sur l’agenda des prochaines sorties](docs/captures/presentation/calendrier-tablette.webp)

![App Store sur téléphone avec le guide Iportail et le catalogue des apps](docs/captures/presentation/boutique-telephone.webp)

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
