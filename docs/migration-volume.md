# Migrer hors ligne vers le rangement v1

L’activation est explicite et se fait avant tout démarrage d’un écrivain, avec la commande ci-dessous. Le serveur lit l’ancien rangement tant que `stockage.json` est absent. Une fois le marqueur publié, il lit la génération désignée sous `v1/`. Un marqueur illisible, une version future ou une génération manquante bloque le démarrage.

## Préparer puis publier

Arrêter le serveur privé ou unique et tous les outils d’écriture, notamment ceux de l’image d’origine qui ne connaissent pas le verrou. Les écritures compatibles prennent un verrou SQLite partagé. La migration exige le verrou exclusif et son fonctionnement doit être vérifié sur le système de fichiers de l’installation. Le rôle public reste en lecture seule et suit le changement de génération. Vérifier la marge disque pour l’archive, l’ancien et le nouveau rangement ainsi que les copies SQLite temporaires. Voir le [guide de sauvegarde](sauvegarde-volume.md) pour les clés séparées, les montages et les permissions.

```sh
DATA_DIR="$VOLUME_HISTORIQUE" node outils/migrer-volume.mjs \
  "$NOUVELLE_ARCHIVE" "$CLE_SAUVEGARDE" "$IMAGE_ORIGINE"
```

Si le coffre dépend d’une clé externe, renseigner `COFFRE_CLE_FICHIER` avec le montage d’origine. La commande sauvegarde l’ancien rangement, restaure cette archive vérifiée dans un espace privé et prépare la génération. Les chemins fixes sont déclarés dans `server/chemins-donnees.js`. Les fichiers inconnus gardent leur chemin relatif sous `.inconnus/`, sauf ceux déjà inclus dans un dossier déplacé entier. Atelier 3D garde la structure de son propre dossier. Les montages externes et la racine Fichiers gardent leur configuration.

Le renommage de `stockage.json` publie le rangement après synchronisation. Une relance avec un marqueur valide ne crée aucune seconde génération. Après interruption avant publication, le verrou est libéré à la fin du processus. Relancer avec un **nouveau nom d’archive** après vérification de l’état du volume et de l’espace libre. Conserver les préparations privées et les générations non référencées jusqu’au contrôle, car elles peuvent contenir des données sensibles. Les noms `.migration`, `v1` et `stockage.json` sont réservés.

## Retour à l’image d’origine

Arrêter les écrivains du candidat. Si des écritures ont eu lieu depuis la bascule, sauvegarder également le volume migré avec l’outil de l’étape 3 et le garder à part. Restaurer l’archive d’origine vers un volume neuf, puis relancer l’image binaire d’origine avec les points de montage habituels. La restauration revient à la date de l’archive. Les écritures ultérieures restent dans le volume migré et son archive.

Pour transférer les accès du coffre vers un volume neuf, suivre la procédure [réinstaller depuis un export du coffre](installation.md#réinstaller-depuis-un-export-du-coffre). La migration de rangement conserve le volume et ses données à l’identique.

## Alias privés Maison

Au démarrage du rôle privé ou unique, Iportail reprend le fichier historique des alias Lumières du rangement actif dans le coffre. Il compare l’empreinte du contenu relu avec celle du fichier et synchronise la copie chiffrée avant le retrait du fichier. Si une copie différente existe, si la source est invalide ou si le coffre est inaccessible, le fichier historique reste en place. Vérifiez le stockage avant de relancer. Aucune valeur d’alias ne paraît dans le diagnostic. Les alias repris entrent dans le fichier portable du coffre.

## Disposition et réglages privés

Iportail enregistre la disposition complète dans le coffre du rôle privé ou unique. Il vérifie son empreinte en relisant le coffre sur disque avant de remplacer `disposition.json` par la projection publique. Les pages, liens et réglages privés restent dans le coffre. Le rôle public utilise une capsule météo chiffrée et une clé locale distincte en `0600` pour faire le même relevé sans publier les coordonnées exactes. Les anciennes copies locales de disposition deviennent des fichiers `disposition-*.json.enc` après relecture de leur contenu. Les fichiers historiques restent pris en charge jusqu’à 2 Mio. Si la relecture échoue, Iportail conserve la source et interrompt la reprise. Quand la disposition dépend du coffre, une mauvaise clé laisse le coffre à son emplacement. Rétablissez la clé d’origine et redémarrez.

Iportail reprend également les anciennes dispositions et révisions restées à la racine d’un volume passé en v1 ou dans une génération abandonnée avant la bascule. Il les conserve, après relecture, comme copies chiffrées `disposition-origine*.json.enc` ou `disposition-v1-*.json.enc` sous les sauvegardes actives. L’aperçu d’un import refuse une disposition historique différente avant toute écriture. La protection de l’emplacement du coffre s’applique dès l’import, avant la création de la projection. La clé météo n’apparaît à son chemin définitif qu’une fois écrite et synchronisée.

Avant le premier démarrage avec ce changement, conserver une sauvegarde réalisée avec l’image d’origine. Pour revenir à cette image, arrêter les écritures et restaurer cette sauvegarde sur un volume séparé selon le [guide du volume](sauvegarde-volume.md). La disposition complète et son historique d’origine se trouvent dans cette sauvegarde. Les modifications faites depuis le premier démarrage restent disponibles dans le coffre et le volume de la nouvelle image.

Avant de mettre à jour l’image, créez la [sauvegarde chiffrée du volume](sauvegarde-volume.md). Pour revenir à une image qui lisait le JSON des alias, restaurez cette archive sur un autre volume selon la procédure ci-dessus. Vérifiez les groupes de lampes et le rattachement de leurs relevés avant de reprendre l’exploitation. Gardez à part la sauvegarde du volume après migration si des écritures plus récentes doivent être préservées.
