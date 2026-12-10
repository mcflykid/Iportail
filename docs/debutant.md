# Guide pas à pas pour débutants

Ce guide explique, sans connaissance de Docker, les réglages qu’Iportail ne peut pas faire à votre place parce qu’ils se font sur le serveur : mesurer l’espace d’un disque, lire la santé SMART des disques, lire Docker, donner l’adresse d’un service, utiliser HomeKit et mettre à jour le fichier `compose.yaml`. Tous les exemples sont fictifs : remplacez les noms et les chemins par les vôtres.

**Mots utiles.**

- Le **compose** est le fichier `compose.yaml`, à côté duquel vit votre installation. Il décrit les conteneurs.
- Un **conteneur** est un programme isolé. Iportail en est un ; Sonarr ou Plex peuvent en être d’autres.
- Un **volume** est ici un disque ou un dossier de votre serveur. Un conteneur ne voit que ce que vous lui montez.
- Après chaque changement du compose ou de `.env`, appliquez-le avec :

```sh
docker compose config --quiet
docker compose up -d
```

La première commande vérifie le fichier (aucun message veut dire qu’il est correct). La seconde relance seulement ce qui a changé.

## Mesurer l’espace d’un volume

**Ce qu’on voit sans ce réglage.** Dans l’app Serveur, la carte **Stockage** affiche « Aucun volume n’est encore mesuré ».

**Pourquoi.** Iportail ne voit pas les disques de votre serveur : il ne voit que ce que vous lui montez. Pour mesurer un disque, on lui monte un **dossier vide** situé sur ce disque. Iportail lit alors l’espace utilisé et libre du disque qui contient ce dossier, sans voir vos fichiers : il n’y a rien à lire dans ce dossier, et le montage est en lecture seule.

**Étapes.**

1. Sur chaque disque ou volume à suivre, créez un dossier vide. Exemple fictif, pour un disque monté sur `/srv/donnees` :

   ```sh
   mkdir -p /srv/donnees/iportail-mesure
   ```

2. À côté de `compose.yaml`, créez le fichier `compose.volumes.yaml` avec une ligne par volume. La partie de droite choisit le nom affiché : `systeme`, `data` ou `home`.

   ```yaml
   services:
     portail:
       volumes:
         # À gauche : votre dossier vide. À droite : le nom du volume, en lecture seule (:ro).
         - /srv/donnees/iportail-mesure:/lecture/supervision/volumes/data:ro
   ```

3. Dans `.env`, ajoutez `:compose.volumes.yaml` à la fin de la ligne `COMPOSE_FILE`, puis lancez `docker compose up -d`.

**Ce que vous devez voir.** Après quelques secondes, la carte **Stockage** de l’app Serveur montre le volume avec son occupation en pourcentage.

**Si rien n’apparaît.** Vérifiez que le dossier existe sur le serveur, que la ligne se termine par `:ro` et que le nom à droite est bien `systeme`, `data` ou `home`. L’option « mesures de l’hôte » (`IPORTAIL_MESURES_HOTE=1`) doit aussi être active : voir [Lire les mesures de l’hôte Linux](installation.md#lire-les-mesures-de-lhôte-linux).

## Lire la santé SMART des disques

**Ce qu’on voit sans ce réglage.** Dans l’app Serveur, rubrique **Stockage**, la fiche d’un disque dit « Santé SMART non activée ».

**Pourquoi.** SMART est le carnet de santé que chaque disque tient sur lui-même (température, secteurs abîmés, usure). Pour le lire, Iportail doit avoir le droit de regarder ce disque, en lecture seule. C’est une option : rien n’est lu tant que vous ne l’avez pas demandé.

**Étapes.**

1. Sur le serveur, listez vos disques :

   ```sh
   ls /dev/sd* /dev/nvme*
   ```

   Gardez les noms entiers (`/dev/sda`, `/dev/nvme0n1`), pas ceux qui finissent par un chiffre de partition (`/dev/sda1`).
2. Dans `.env`, ajoutez la ligne `IPORTAIL_SMART=1`.
3. Dans `compose.smart.yaml` (joint à chaque release), retirez le `#` devant `devices:` et ajoutez une ligne par disque. Exemple fictif :

   ```yaml
       devices:
         - /dev/sda:/dev/sda:r
   ```

   Gardez le même nom des deux côtés et le `:r` final (lecture seule). Ajoutez `:compose.smart.yaml` à la fin de la ligne `COMPOSE_FILE` de `.env`, comme pour les volumes.
4. Appliquez avec `docker compose config --quiet`, puis `docker compose up -d`.

**Ce que vous devez voir.** Environ 20 secondes après le démarrage, la fiche du disque affiche « Santé SMART : En bon état » avec sa température. Le journal contient `smart_active`.

**Si rien n’apparaît.** Un boîtier USB qui ne transmet pas SMART donne « SMART illisible » : c’est une limite du boîtier. Les disques d’un Synology se lisent dans l’app Synology, pas par cette option. Les détails techniques sont dans [Lire la santé SMART des disques](installation.md#lire-la-santé-smart-des-disques).

## Lire Docker (conteneurs)

**Ce qu’on voit sans ce réglage.** Un widget de conteneurs affiche « Lecture de Docker non configurée » ou « Docker indisponible ».

**Pourquoi.** Pour dire quels conteneurs tournent, Iportail doit parler à Docker. Le `compose.yaml` publié le prévoit déjà, en lecture seule : Iportail peut lister et mesurer, jamais démarrer, arrêter ni créer un conteneur. Le message apparaît donc surtout si vous avez retiré ces lignes ou si Docker est installé autrement (Docker sans root, par exemple).

**Étapes.**

1. Vérifiez que le conteneur est en bonne santé :

   ```sh
   docker compose ps
   ```

2. Dans `compose.yaml`, service `portail`, retrouvez le montage de la socket de Docker (`/var/run/docker.sock`, monté en lecture seule sous `/iportail-moteur`). Si votre Docker place la socket ailleurs, corrigez la partie gauche (`source`) seulement.
3. Après chaque changement, appliquez avec `docker compose up -d`.

**Ce que vous devez voir.** Dans le journal (`docker compose logs portail`), la ligne `docker_lecture_active` ; les widgets de conteneurs se remplissent.

**Si vous ne voulez pas de cette lecture.** Retirez ces lignes : le portail fonctionne, et les widgets de conteneurs gardent le message. Les détails de sécurité sont dans [Lecture de Docker](installation.md#lecture-de-docker).

## Donner l’adresse d’un service

**Ce qu’on voit.** Dans Réglages, la ligne **Adresse du service** d’une intégration (Sonarr, Plex, qBittorrent…) ouvre une fenêtre pour saisir où joindre ce service.

**Quelle adresse donner.**

- **Le service tourne dans un conteneur du même réseau Docker qu’Iportail** : donnez l’adresse du conteneur, `http://nom-du-conteneur:port`. Le port est le port **interne**, celui sur lequel le service écoute dans son conteneur (8989 pour Sonarr par exemple), pas celui que vous avez peut-être publié sur le serveur. Exemple fictif : `http://sonarr:8989`. Les conteneurs doivent partager un réseau : voir [Joindre des services sur un autre réseau Docker](installation.md#joindre-des-services-sur-un-autre-réseau-docker).
- **Le service est ailleurs** (autre machine) : donnez son adresse complète, par exemple `http://192.168.X.20:8989`.

**Autoriser la nouvelle adresse.** Par sécurité, Iportail n’accepte que les adresses que le **serveur** a autorisées, pas celles qu’on saisit dans le navigateur. Le message « Adresse non autorisée par le serveur » veut dire que l’adresse n’est pas dans la liste.

1. Ouvrez (ou créez) le fichier `iportail.env`, à côté de `compose.yaml`.
2. Ajoutez une ligne `<SERVICE>_URL_ORIGINES=<origine>`, où `<origine>` est le début de l’adresse : protocole, nom et port, sans chemin. Exemple fictif :

   ```sh
   SONARR_URL_ORIGINES=http://sonarr:8989
   ```

   Pour plusieurs adresses, séparez-les par une virgule. Le nom exact de la variable est affiché dans la fenêtre **Adresse du service**.
3. Relancez avec `docker compose up -d`, puis enregistrez de nouveau l’adresse dans Réglages.

**Ressaisir les clés.** Quand le serveur de l’adresse change, Iportail demande de saisir à nouveau les clés du service (clé d’API, mot de passe) dans la même fenêtre. C’est volontaire : sans cela, une personne qui volerait une session d’administration pourrait rediriger l’adresse vers son propre serveur et y recevoir votre clé, sans jamais la lire. Si l’adresse garde le même serveur, rien n’est à ressaisir.

## Utiliser HomeKit avec un service sur le même serveur

**Le piège.** HomeKit demande à Iportail un réseau particulier, nommé `macvlan` (voir [Caméras dans Apple Maison](apple-maison.md)). Avec ce réseau, le conteneur ne peut pas joindre le serveur qui l’héberge par son adresse locale (`192.168.X.10` par exemple) : c’est normal, c’est la règle de macvlan.

**La solution.** Les services du même serveur se joignent par un réseau Docker partagé, avec le nom du conteneur.

1. Créez le réseau une seule fois (nom fictif) :

   ```sh
   docker network create reseau-services
   ```

2. Dans `.env`, indiquez ce réseau à Iportail : `IPORTAIL_RESEAU_MEDIA=reseau-services` (voir [Réinstaller avec un réseau média existant](installation.md#réinstaller-avec-un-réseau-média-existant)). Le conteneur du service doit être sur le même réseau.
3. Dans `iportail.env`, autorisez l’adresse : `DOCKHAND_URL_ORIGINES=http://dockhand:3000` (exemple fictif ; remplacez par le service et le port internes).
4. Relancez avec `docker compose up -d`, puis, dans Réglages, saisissez `http://dockhand:3000` comme adresse du service et **ressaisissez ses clés** (voir la section précédente).

**Ce que vous devez voir.** Le service répond dans Iportail, alors que l’adresse locale du serveur reste injoignable : c’est attendu.

## Mettre à jour le compose

À chaque version, Iportail peut demander des lignes de plus dans le `compose.yaml`. Ne modifiez pas votre fichier à la main : téléchargez celui de la version voulue (joint à chaque release) et reportez-y vos propres réglages.

Les lignes à retrouver dans le service `portail`, que le journal signale (`docker_lecture_sans_root`, `docker_proxy_indisponible`) si elles manquent :

```yaml
    user: "0:0"                       # démarre en root pour séparer ses deux comptes, puis les perd
    tmpfs:
      - /tmp:size=256m
      - /run/iportail-docker:size=1m,uid=1001,gid=1002,mode=0750   # passage vers le lecteur de Docker
```

**Pour vérifier.** `docker compose config --quiet` ne doit rien afficher, puis `docker compose up -d`. Dans le journal (`docker compose logs portail`), l’absence de `docker_lecture_sans_root` et de `docker_proxy_indisponible` confirme que la mise à jour est prise en compte.
