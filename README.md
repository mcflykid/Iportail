# Iportail

Iportail est un portail web modulaire en français. Organisez une page d’accueil avec des widgets, des raccourcis et un Dock. Ouvrez Calendrier pour consulter les sorties de vos sources configurées, Actualités pour lire vos flux ou les apps privées pour accéder à vos fichiers, à Maison et à vos intégrations. Le portail peut démarrer sans appareil ni service externe configuré.

Réglages permet de personnaliser l’affichage et d’accéder, après connexion, aux paramètres d’administration et au Journal des visites. L’App Store local présente les modules livrés et permet d’activer ceux qui sont disponibles. La visibilité des apps, des widgets et des pages dépend du rôle du serveur, de la session et des modules actifs.

[La version du dépôt](package.json) décrit le code de la révision consultée. Pour connaître la version effectivement en service, vérifiez l’instance concernée et le suivi de déploiement. Les captures ci-dessous montrent la version `0.2.36` telle qu’elle était sur `main` lors de la recette locale.

## Aperçu sur données fictives

Ces écrans ont été rendus dans Chromium sur une instance locale, avec un volume temporaire et des réponses de démonstration pour la météo et les sorties.

![Accueil d’Iportail sur tablette avec les widgets Horloge, Météo et Prochaines sorties et les tuiles des apps natives](docs/captures/presentation/accueil-tablette.webp)

*Accueil sur tablette, en clair. Les prévisions de Val-des-Lunes et les titres de sorties sont inventés.*

![Réglages sur bureau avec la navigation latérale et les choix d’apparence du portail](docs/captures/presentation/reglages-bureau.webp)

*Réglages sur bureau, en mode visiteur. La section Apparence permet de choisir le thème.*

![Calendrier sur tablette en thème sombre, ouvert sur la liste des prochaines sorties fictives](docs/captures/presentation/calendrier-tablette.webp)

*Calendrier sur tablette, en vue Agenda. Les titres et leurs états servent à la démonstration.*

![App Store local sur téléphone, avec le Guide iPortail à la une et la liste des modules par catégorie](docs/captures/presentation/boutique-telephone.webp)

*App Store sur téléphone, depuis l’espace privé de démonstration. L’onglet Découvrir présente le Guide iPortail et les modules du catalogue.*

## Essayer en local

Avec Node.js 22.13 ou ultérieur, lancez la commande suivante depuis la racine du dépôt.

```sh
npm run dev
```

Ouvrez l’adresse de l’accueil affichée dans le terminal. Pour essayer l’administration, ouvrez aussi l’adresse d’administration indiquée. Au premier démarrage, l’assistant demande le code temporaire du fichier `data/runtime/code-installation`. Si vous avez défini `DATA_DIR`, lisez le fichier `code-installation` dans ce dossier. Suivez ensuite les étapes pour [saisir le code et activer la double authentification](docs/installation.md#saisir-le-code-et-activer-la-double-authentification).

## Installer avec Docker Compose

Pour installer depuis une image publiée, prenez le fichier `compose.yaml` joint à la release. Le [guide d’installation](docs/installation.md#installer-une-image-publiée) décrit le démarrage sans clone et l’import d’un coffre existant.

Pour construire l’image à partir des sources, lancez ces commandes depuis la racine du dépôt.

```sh
docker compose up --build -d
docker compose ps
```

Pour une administration accessible depuis un autre appareil, suivez les sections [séparation des rôles et HTTPS](docs/installation.md#accès-distant-et-séparation-des-rôles) et [profil Caddy](docs/installation.md#profil-https-avec-caddy).

La préparation des canaux Compose stable et développement est suivie dans [#617](https://github.com/mcflykid/Iportail/issues/617). Les commandes ci-dessus décrivent l’installation locale actuelle.

## Guides

| Besoin | Documentation |
| --- | --- |
| Prendre en main l’interface | [Réglages et personnalisation](docs/reglages.md), [App Store et catalogue](docs/catalogue-apps.md), [actualisation des widgets](docs/actualisation-widgets.md) |
| Administrer le portail | [Installation et compte](docs/installation.md), [Journal des visites et protection des données](docs/journal-connexions.md) |
| Sauvegarder ou changer de version | [Sauvegarde et restauration](docs/sauvegarde-volume.md), [migration du volume](docs/migration-volume.md) |
| Relier des services et des appareils | [Variables et intégrations](docs/variables-environnement.md), [Freebox](modules/freebox/README.md), [Synology](modules/synology/README.md), [Atelier 3D](modules/atelier3d/README.md) |
| Contribuer et reprendre un chantier | [Règles du dépôt](AGENTS.md), [guide de travail et de reprise](docs/travail-et-reprise.md), [gouvernance des versions](docs/travail-et-reprise.md#gouvernance-du-projet) |

## Vérifier le projet

`npm test` exécute les tests du portail et des modules. Les essais en navigateur requièrent Chromium. Les modèles de workflows fournis dans [`outils/ci/`](outils/ci/) sont des références pour une installation qui souhaite les activer.

## Contenu distribué

Le dépôt contient le code, les tests réutilisables, les ressources graphiques génériques et des exemples. Les configurations d’installation, les données d’usage, les sauvegardes, les rapports et les captures personnelles se conservent en dehors du dépôt. Les avis de licence des composants sont fournis avec les polices et les modules concernés.

### Verrouillage des dépendances de l’image

La construction utilise des verrous distincts pour Linux `amd64` et `arm64`. Les installateurs vérifient les empreintes des roues CPython 3.14 et des APK Alpine 3.24. Les fichiers `requirements.txt` servent à déclarer les dépendances des modules. Lors d’une mise à jour, régénérer les deux verrous des roues et des APK concernés ensemble. Le miroir Alpine peut retirer une ancienne révision. Si cela arrive, vérifier le miroir puis lancer `python3 outils/regenerer-verrous-alpine.py` pour régénérer les deux listes APK et leurs empreintes. Vérifier également la version Python avant de reconstruire les verrous de roues. Les inventaires de paquets se trouvent dans `/usr/share/iportail/inventaires/` dans l’image.
