# Iportail

Iportail est un portail web modulaire en français. Sa page d’accueil rassemble des apps et des widgets dans une grille adaptée à la tablette. Réglages donne accès à l’administration, au Journal des visites et aux pages privées. Maison, Actualités, Calendrier, Fichiers, Freebox, Synology et HP DeskJet sont fournis sous forme de modules. Dans Maison, l’onglet Énergie regroupe les relevés des appareils et du compteur Linky.

## Essayer en local

Avec Node.js 22.13 ou ultérieur, exécuter `npm run dev` depuis la racine, puis ouvrir l’adresse locale affichée au démarrage. Les comptes, la météo et les appareils se configurent sur chaque installation. Les données d’exécution sont écrites dans `data/runtime/` ou dans le dossier indiqué par `DATA_DIR`.

## Installer le conteneur

Le [guide d’installation](docs/installation.md) décrit le lancement local avec Compose, la création du compte administrateur et la conservation des données. La [référence des variables](docs/variables-environnement.md) couvre les intégrations facultatives et les paramètres de déploiement.

### Lecture de Docker

Le portail fonctionne sans accès à Docker. Pour activer les mesures et les fiches des conteneurs sur un hôte Linux, relever le GID de la socket du moteur avec `stat -c '%g' /var/run/docker.sock`, puis renseigner `DOCKER_SOCKET_GID`. Ajouter le fichier de composition du proxy au profil utilisé, par exemple `docker compose -f compose.yaml -f compose.docker.yaml up --build -d`.

Monter la socket du moteur uniquement dans `proxy-docker`. Ce service sans réseau expose une seconde socket qui accepte la liste des conteneurs et des images, les statistiques ponctuelles et une inspection filtrée. Le portail vérifie que les réponses proviennent de ce protocole. Le montage en lecture seule d’une socket du moteur donne toujours les droits du moteur au processus qui l’ouvre. Réserver les deux volumes et le service proxy à cette installation.

## Vérifier le projet

`npm test` exécute les tests du portail et des modules. Les essais en navigateur requièrent Chromium. Les modèles de workflows fournis dans `outils/ci/` sont des références pour une installation qui souhaite les activer.

## Contenu distribué

Le dépôt contient le code, les tests réutilisables, les ressources graphiques génériques et des exemples. Les configurations d’installation, les données d’usage, les sauvegardes, les rapports et les captures personnelles se conservent en dehors du dépôt. Les avis de licence des composants sont fournis avec les polices et les modules concernés.
