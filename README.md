# Iportail

Iportail est un portail web modulaire en français. Sa page d’accueil rassemble des apps et des widgets dans une grille adaptée à la tablette. Réglages donne accès à l’administration, au Journal des visites et aux pages privées. Maison, Actualités, Calendrier, Fichiers, Freebox, Synology et HP DeskJet sont fournis sous forme de modules. Dans Maison, l’onglet Énergie regroupe les relevés des appareils et du compteur Linky.

## Essayer en local

Avec Node.js 22.13 ou ultérieur, exécuter `npm run dev` depuis la racine, puis ouvrir l’adresse locale affichée au démarrage. Les comptes, la météo et les appareils se configurent sur chaque installation. Les données d’exécution sont écrites dans `data/runtime/` ou dans le dossier indiqué par `DATA_DIR`.

## Installer le conteneur

Le [guide d’installation](docs/installation.md) décrit le lancement local avec Compose, la création du compte administrateur et la conservation des données. La [référence des variables](docs/variables-environnement.md) couvre les intégrations facultatives et les paramètres de déploiement.

Fichiers limite les envois, les copies et les modifications de texte à une écriture volumineuse à la fois par instance. Le quota inclut la corbeille. `FICHIERS_QUOTA_OCTETS` fixe la taille totale des fichiers à 1 Tio par défaut. `FICHIERS_RESERVE_OCTETS` conserve 1 Gio libre par défaut sur le système de fichiers de destination. Les deux valeurs sont exprimées en octets. Quand une très grande arborescence dépasse la limite de mesure, le quota par défaut s’appuie sur la réserve de disque. Une limite personnalisée exige une mesure complète. Pour un volume utilisé aussi par d’autres applications ou instances, configurer un quota du système de fichiers à la source.

## Vérifier le projet

`npm test` exécute les tests du portail et des modules. Les essais en navigateur requièrent Chromium. Les modèles de workflows fournis dans `outils/ci/` sont des références pour une installation qui souhaite les activer.

## Contenu distribué

Le dépôt contient le code, les tests réutilisables, les ressources graphiques génériques et des exemples. Les configurations d’installation, les données d’usage, les sauvegardes, les rapports et les captures personnelles se conservent en dehors du dépôt. Les avis de licence des composants sont fournis avec les polices et les modules concernés.
