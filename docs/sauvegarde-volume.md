# Sauvegarder et restaurer le volume Iportail

L’outil autonome `outils/sauvegarde-volume.mjs` fonctionne avec Node.js 24 ou plus récent. Il traite le volume indiqué par `DATA_DIR` en conservant ses chemins relatifs. L’archive chiffre le contenu, les noms et l’inventaire. Elle associe les fichiers à l’identifiant immuable de l’image d’origine. Conserver cette image séparément pour pouvoir la redémarrer.

Pour refaire une installation propre avec les accès déjà enregistrés dans le coffre, utilisez aussi [l’export portable chiffré](installation.md#réinstaller-depuis-un-export-du-coffre). Gardez une sauvegarde du volume pour reprendre l’état complet, notamment les sessions, historiques et bases SQLite. Le compte du portail et sa double authentification sont désormais chiffrés dans le coffre du volume. Sauvegardez séparément les montages externes et la racine Fichiers.

La sauvegarde du volume couvre le coffre, la projection publique, sa clé météo locale et les copies `sauvegardes/disposition-*.json.enc`. Les copies historiques utilisent la clé du coffre d’origine. Conservez son montage si cette clé est externe. L’export portable comprend la disposition courante et la réinstallation crée sa propre clé météo locale.

La sauvegarde du volume inclut la copie publiée des mentions légales et le coffre qui conserve leur texte pour un transfert.

La sauvegarde inclut les définitions de connecteurs dans le coffre et les fichiers encore présents sous `catalogue/`. Les autorisations de destination définies dans l’environnement sont à conserver avec la configuration du conteneur.

Les photos des fiches de filament restent dans le répertoire privé de l’Atelier 3D et sont couvertes par la sauvegarde du volume. Les réglages de ces fiches entrent dans l’export portable du coffre.

La sauvegarde du volume contient le matériel client MQTT de l’Atelier 3D conservé dans le coffre, ou ses fichiers historiques à l’intérieur du volume. Si le matériel est monté séparément, sauvegardez ce montage avec la configuration qui le désigne. L’export portable v2 transporte le matériel déjà dans le coffre vers une installation compatible.

## Préparer la copie

1. Arrêter les instances qui utilisent le volume, y compris les outils d’import. Le contrôle des modifications pendant la copie complète cet arrêt. Il ne rend pas cohérentes des écritures simultanées dans plusieurs fichiers.
2. Choisir un dossier d’archives sur un stockage séparé, inaccessible au conteneur Iportail. Utiliser un système de fichiers qui permet les liens physiques et la synchronisation des écritures. Restreindre le dossier à `0700` et réserver l’accès à un compte de sauvegarde sans privilèges. Donner à ce compte les droits de lecture nécessaires sur le volume. Choisir un dossier distinct et protégé pour les clés.
3. Créer une clé de sauvegarde aléatoire **binaire** de 32 octets dans le dossier des clés. Par exemple, avec un chemin neuf, `(umask 077; set -C; openssl rand 32 > /chemin/prive/cles/sauvegarde)`. Conserver cette clé séparément de l’archive. Si Iportail utilise `COFFRE_CLE_FICHIER`, rendre aussi la clé d’origine accessible à la commande avec cette variable et un montage en lecture seule. La clé externe du coffre reste sur son montage.
4. Relever l’empreinte `sha256:…` de l’image locale qui utilise le volume, par exemple via `docker image inspect --format '{{.Id}}' NOM_IMAGE`. Conserver cette image ou l’exporter par `docker image save` vers un stockage protégé.

Sur l’hôte, renseigner dans le shell les chemins physiques du volume, de l’archive et des clés, puis lancer la commande depuis le dépôt.

```sh
DATA_DIR="$VOLUME_ORIGINE" node outils/sauvegarde-volume.mjs creer "$ARCHIVE" "$CLE_SAUVEGARDE" "$IMAGE_ORIGINE"
```

La commande copie les bases SQLite en intégrant leurs journaux de transaction et vérifie leur intégrité. L’archive finale apparaît après vérification de la copie et contrôle que la source est restée stable. Les liens symboliques, liens physiques et fichiers spéciaux sont refusés. Les montages externes, dont la racine de l’app Fichiers, les clés montées et la configuration du conteneur, se sauvegardent séparément en conservant leurs emplacements de montage. Sans la même racine Fichiers, les liens restaurés gardent leurs références mais ne retrouvent pas leur contenu.

## Restaurer et reprendre avec l’image d’origine

1. Garder les instances arrêtées. Conserver le volume actuel à part. Choisir un chemin **inexistant** dans un répertoire parent protégé, par exemple le chemin d’origine après mise à l’écart de l’ancien volume.
2. Utiliser la même clé de sauvegarde, le même identifiant d’image et, si elle est externe, la clé d’origine du coffre avec `COFFRE_CLE_FICHIER`.

```sh
DATA_DIR="$VOLUME_A_RESTAURER" node outils/sauvegarde-volume.mjs restaurer "$ARCHIVE" "$CLE_SAUVEGARDE" "$IMAGE_ORIGINE"
```

3. Vérifier que le compte qui lancera l’image est propriétaire du volume restauré. L’image Iportail utilise `1000:1000`. La restauration crée les dossiers en `0700` et les fichiers en `0600`. Charger au besoin l’image conservée via `docker image load`, vérifier son empreinte et redémarrer cette image avec le volume restauré à son point de montage d’origine. Remettre les montages externes et la configuration d’origine, notamment la racine Fichiers et sa clé de coffre le cas échéant.
4. Contrôler une session existante, un historique et un lien avant de rouvrir le service. Conserver l’archive, l’image et le volume mis à l’écart jusqu’à validation de la reprise.

La restauration vérifie l’authenticité de l’archive, l’empreinte de chaque fichier, SQLite et la clé du coffre avant de rendre le volume disponible. Une destination existante bloque l’opération. En cas d’erreur d’E/S après la publication, contrôler la présence de la destination avant toute relance.

## Répéter une restauration hors production

Préparez un espace temporaire privé, distinct de tout volume Iportail. Avec l’image disponible localement, relevez son identifiant immuable comme pour la sauvegarde. Dans un terminal local, sélectionnez l’archive et ses clés. Si l’installation utilise Fichiers, renseignez `FICHIERS_RACINE` avec la racine du montage d’exercice. Fournissez aussi `COFFRE_CLE_FICHIER` si la clé d’origine était montée séparément.

```sh
TMPDIR="$ESPACE_PRIVE_D_EXERCICE" node outils/repeter-restauration.mjs "$ARCHIVE" "$CLE_SAUVEGARDE" "$IMAGE_ORIGINE"
```

Le contrôle restaure une copie privée, compare l’identifiant fourni à celui de l’archive, vérifie les fichiers, SQLite et le coffre, puis efface la copie. Si une racine Fichiers est déclarée, il contrôle qu’elle est accessible en lecture. Vérifiez séparément que chaque montage d’exercice correspond au contenu attendu. La commande ne démarre pas le portail et n’utilise pas `DATA_DIR` comme destination. Après un arrêt forcé de l’outil ou de la machine, inspectez l’espace privé pour repérer les dossiers `iportail-exercice-*` avant de réessayer.

### Rejouer l’essai sur des données fictives

Avec Node.js 24 ou plus récent, lancez la même recette sur Mac et dans la suite Node de la CI.

```sh
node --test test/exercice-restauration.test.js
```

Le test prépare un portail fictif, crée une archive chiffrée, retire le volume de départ et démarre un nouveau processus avec la copie restaurée. Il vérifie la connexion avec le second facteur, puis compare les apps actives, les réglages, un accès du coffre et la disposition. L’écoute est limitée à la boucle locale et les fichiers temporaires sont supprimés après l’essai.

Le Journal propose de refaire cet essai tous les trois mois. Si vous souhaitez recevoir un rappel, ajoutez-le à votre calendrier. Pour contrôler vos propres sauvegardes, gardez le portail en service et vérifiez séparément une copie isolée avec son image et ses montages, avant toute remise en service.

## Espace et fichiers temporaires

Prévoir l’espace pour l’archive (jusqu’à la taille des données plus l’inventaire), pour la restauration dans le dossier parent du nouveau volume, et pour les copies SQLite en cours de sauvegarde. SQLite utilise un dossier privé sous `TMPDIR` ou l’emplacement temporaire système. Choisir un emplacement temporaire protégé et hors du volume, avec assez d’espace pour la copie de travail et les instantanés SQLite. Après un arrêt brutal, des dossiers privés `.iportail-sqlite-*`, `.iportail-archive-*` ou `.iportail-restauration-*` peuvent subsister. Vérifier que l’outil est arrêté avant de traiter ces restes comme des données privées.

L’outil accepte jusqu’à 16 Gio et 4 096 entrées dans le volume. Il vérifie l’espace libre et signale aussi les erreurs de stockage pendant l’opération. L’archive, ses clés et les fichiers temporaires restent hors de Git et du contexte de construction Docker.
