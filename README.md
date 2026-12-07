# Iportail

Iportail est un portail web personnel en français. Personnalisez votre accueil avec des widgets et des raccourcis, consultez vos prochaines sorties et retrouvez vos services dans des applications intégrées.

## Installation

1. Téléchargez le fichier `compose.yaml` de la dernière version stable et placez-le dans un dossier dédié. [Télécharger compose.yaml](https://github.com/mcflykid/Iportail/releases/latest/download/compose.yaml)
2. Dans ce dossier, démarrez Iportail avec Docker Compose.

   ```sh
   docker compose up -d
   ```

3. Sur l’ordinateur qui exécute Docker, ouvrez `http://localhost:8081/admin/`. Récupérez le code d’installation avec la commande suivante, puis suivez l’assistant pour créer votre compte administrateur.

   ```sh
   docker compose exec portail cat /donnees/code-installation
   ```

Le guide d’installation couvre aussi l’import d’un coffre existant et l’accès à distance. [Guide d’installation](docs/installation.md)

## Iportail en images

Les trois captures montrent une instance de démonstration en fonctionnement avec des données fictives.

![Accueil sur tablette avec les widgets Horloge, Météo et Prochaines sorties et les raccourcis des apps](docs/captures/presentation/accueil-tablette.webp)

![Calendrier sur tablette en mode sombre, ouvert sur l’agenda des prochaines sorties](docs/captures/presentation/calendrier-tablette.webp)

![App Store sur téléphone avec le guide Iportail et le catalogue des apps](docs/captures/presentation/boutique-telephone.webp)

[Crédits et références d’interface](docs/credits-interface.md)

## Licence

Iportail est distribué sous la licence [GNU AGPL-3.0](LICENSE) ou toute version ultérieure. Vous pouvez l’utiliser, l’étudier, le modifier et le redistribuer. Toute version modifiée, y compris proposée en ligne à d’autres personnes, doit rester disponible sous la même licence avec son code source.

Les composants tiers conservent leur propre licence, indiquée à côté de leur code (par exemple `modules/atelier3d/`, `licences/` et `assets/`). Les logos des services restent la propriété de leurs titulaires.

