# Iportail

Iportail est un portail web modulaire en français. Sa page d’accueil rassemble des apps et des widgets dans une grille adaptée à la tablette. Réglages donne accès à l’administration, au Journal des visites et aux pages privées. Maison, Actualités, Calendrier, Fichiers, Freebox, Synology et HP DeskJet sont fournis sous forme de modules. Dans Maison, l’onglet Énergie regroupe les relevés des appareils et du compteur Linky.

## Essayer en local

Avec Node.js 22.13 ou ultérieur, exécuter `npm run dev` depuis la racine, puis ouvrir l’adresse locale affichée au démarrage. Les comptes, la météo et les appareils se configurent sur chaque installation. Les données d’exécution sont écrites dans `data/runtime/` ou dans le dossier indiqué par `DATA_DIR`.

## Installer le conteneur

Le [guide d’installation](docs/installation.md) décrit le lancement local avec Compose, la création du compte administrateur et la conservation des données. La [référence des variables](docs/variables-environnement.md) couvre les intégrations facultatives et les paramètres de déploiement. Le [guide de sauvegarde](docs/sauvegarde-volume.md) décrit la copie chiffrée hors ligne et le retour à l’image d’origine. Le [guide de migration](docs/migration-volume.md) détaille l’activation facultative du rangement v1.

### Administration derrière HTTPS

Démarrer le profil avec `docker compose -f compose.https.yaml up --build -d`, puis ouvrir `https://localhost:8443/admin/`. Le proxy Caddy est le seul service publié, sur la boucle locale. Il émet un certificat via sa propre autorité. Importer le certificat public de cette autorité dans le magasin de confiance du poste client avant la première connexion. Il se trouve dans le conteneur Caddy à `/data/caddy/pki/authorities/local/root.crt`. Conserver le volume Caddy privé, car il contient aussi la clé de cette autorité.

Le portail exige une double authentification et un cookie Secure. Il accepte les requêtes administratives de l’adresse du proxy sur le réseau de transit, avec le `Host` configuré, port inclus. Le contrôle utilise le pair TCP. Seule la sonde de santé peut passer par la boucle locale du portail. Pour employer un autre nom, renseigner `IPORTAIL_ADMIN_HOTE` avec le nom DNS attendu, sans port. Réserver la publication du proxy au réseau d’administration. Utiliser une instance `ROLE=public` distincte pour le site Internet.

Fichiers limite les envois, les copies et les modifications de texte à une écriture volumineuse à la fois par instance. Le quota inclut la corbeille. `FICHIERS_QUOTA_OCTETS` fixe la taille totale des fichiers à 1 Tio par défaut. `FICHIERS_RESERVE_OCTETS` conserve 1 Gio libre par défaut sur le système de fichiers de destination. Les deux valeurs sont exprimées en octets. Quand une très grande arborescence dépasse la limite de mesure, le quota par défaut s’appuie sur la réserve de disque. Une limite personnalisée exige une mesure complète. Pour un volume utilisé aussi par d’autres applications ou instances, configurer un quota du système de fichiers à la source.

## Vérifier le projet

`npm test` exécute les tests du portail et des modules. Les essais en navigateur requièrent Chromium. Les modèles de workflows fournis dans `outils/ci/` sont des références pour une installation qui souhaite les activer.

## Contenu distribué

Le dépôt contient le code, les tests réutilisables, les ressources graphiques génériques et des exemples. Les configurations d’installation, les données d’usage, les sauvegardes, les rapports et les captures personnelles se conservent en dehors du dépôt. Les avis de licence des composants sont fournis avec les polices et les modules concernés.

### Verrouillage des dépendances de l’image

La construction utilise des verrous distincts pour Linux `amd64` et `arm64`. Les installateurs vérifient les empreintes des roues CPython 3.14 et des APK Alpine 3.24. Les fichiers `requirements.txt` servent à déclarer les dépendances des modules. Lors d’une mise à jour, régénérer les deux verrous des roues et des APK concernés ensemble. Le miroir Alpine peut retirer une ancienne révision. Si cela arrive, vérifier le miroir puis lancer `python3 outils/regenerer-verrous-alpine.py` pour régénérer les deux listes APK et leurs empreintes. Vérifier également la version Python avant de reconstruire les verrous de roues. Les inventaires de paquets se trouvent dans `/usr/share/iportail/inventaires/` dans l’image.
