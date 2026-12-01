# Iportail

Iportail est un portail web modulaire en français. Sa page d’accueil rassemble des apps et des widgets dans une grille adaptée à la tablette. Réglages donne accès à l’administration, au Journal des visites et aux pages privées. Maison, Actualités, Calendrier, Fichiers, Freebox, Synology et HP DeskJet sont fournis sous forme de modules. Dans Maison, l’onglet Énergie regroupe les relevés des appareils et du compteur Linky.

## Essayer en local

Avec Node.js 22.13 ou ultérieur, exécuter `npm run dev` depuis la racine, puis ouvrir l’adresse locale affichée au démarrage. Les comptes, la météo et les appareils se configurent sur chaque installation. Les données d’exécution sont écrites dans `data/runtime/` ou dans le dossier indiqué par `DATA_DIR`.

## Installer le conteneur

Le [guide d’installation](docs/installation.md) décrit le lancement local avec Compose, la création du compte administrateur et la conservation des données. La [référence des variables](docs/variables-environnement.md) couvre les intégrations facultatives et les paramètres de déploiement.

La construction utilise des verrous distincts pour Linux `amd64` et `arm64`. Les installateurs vérifient les empreintes des roues CPython 3.14 et des APK Alpine 3.24. Les fichiers `requirements.txt` servent à déclarer les dépendances des modules. Lors d’une mise à jour, régénérer les deux verrous des roues et des APK concernés ensemble. Le miroir Alpine peut retirer une ancienne révision. Si cela arrive, vérifier le miroir puis lancer `python3 outils/regenerer-verrous-alpine.py` pour régénérer les deux listes APK et leurs empreintes. Vérifier également la version Python avant de reconstruire les verrous de roues. Les inventaires de paquets se trouvent dans `/usr/share/iportail/inventaires/` dans l’image.

## Vérifier le projet

`npm test` exécute les tests du portail et des modules. Les essais en navigateur requièrent Chromium. Les modèles de workflows fournis dans `outils/ci/` sont des références pour une installation qui souhaite les activer.

## Contenu distribué

Le dépôt contient le code, les tests réutilisables, les ressources graphiques génériques et des exemples. Les configurations d’installation, les données d’usage, les sauvegardes, les rapports et les captures personnelles se conservent en dehors du dépôt. Les avis de licence des composants sont fournis avec les polices et les modules concernés.
