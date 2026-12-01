# Iportail

Iportail est un portail web modulaire en français. Sa page d’accueil rassemble des apps et des widgets dans une grille adaptée à la tablette. Réglages donne accès à l’administration, au Journal des visites et aux pages privées. Maison, Actualités, Calendrier, Fichiers, Freebox, Synology et HP DeskJet sont fournis sous forme de modules. Dans Maison, l’onglet Énergie regroupe les relevés des appareils et du compteur Linky.

## Essayer en local

Avec Node.js 22.13 ou ultérieur, exécuter `npm run dev` depuis la racine, puis ouvrir l’adresse locale affichée au démarrage. L’accueil de démonstration contient une horloge et la météo de Paris. Les comptes et appareils se configurent sur chaque installation. Les données d’exécution sont écrites dans `data/runtime/` ou dans le dossier indiqué par `DATA_DIR`.

## Construire le conteneur

```sh
docker compose up --build -d
```

Ouvrir le portail sur le port 8081 de la boucle locale. Le volume nommé conserve ses données. Lors de la première configuration, utiliser le code d’installation fourni par le processus. Renseigner les accès de services par les Réglages ou les fichiers privés de l’installation.

Pour activer Fichiers, monter un volume dédié et indiquer son chemin absolu dans `FICHIERS_RACINE`. Utiliser deux dossiers hôtes distincts, par exemple `./documents-partageables` pour Fichiers et un volume nommé pour `DATA_DIR`. Le contrôle compare les dossiers résolus dans le conteneur. Vérifier également les sources affichées par `docker compose config` avant le démarrage. Deux montages ne doivent ni réutiliser le même dossier hôte, ni monter l’un de ses parents ou sous-dossiers dans l’autre volume.

## Vérifier le projet

`npm test` exécute les tests du portail et des modules. Les essais en navigateur requièrent Chromium. Les modèles de workflows fournis dans `outils/ci/` sont des références pour une installation qui souhaite les activer.

## Contenu distribué

Le dépôt contient le code, les tests réutilisables, les ressources graphiques génériques et des exemples. Les configurations d’installation, les données d’usage, les sauvegardes, les rapports et les captures personnelles se conservent en dehors du dépôt. Les avis de licence des composants sont fournis avec les polices et les modules concernés.
