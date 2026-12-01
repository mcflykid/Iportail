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

Avant de mettre à jour l’image, créez la [sauvegarde chiffrée du volume](sauvegarde-volume.md). Pour revenir à une image qui lisait le JSON des alias, restaurez cette archive sur un autre volume selon la procédure ci-dessus. Vérifiez les groupes de lampes et le rattachement de leurs relevés avant de reprendre l’exploitation. Gardez à part la sauvegarde du volume après migration si des écritures plus récentes doivent être préservées.

## Abonnements et vues Actualités

Au premier démarrage du module privé, Iportail reprend les abonnements, leur ordre, les catégories et les vues enregistrées dans le coffre. Il vérifie la copie chiffrée avant de remplacer les URL de flux dans SQLite et de nettoyer son journal. La base conserve les identifiants, les articles, les favoris et l’historique de lecture. Les redirections conservées localement sont chiffrées et se reconstruisent lors des collectes.

Avant la mise à jour, sauvegardez le volume à froid. Pour revenir à une image qui lisait les URL dans SQLite, restaurez cette archive d’origine sur un autre volume selon la procédure ci-dessus. Gardez le volume récent à part. Après une réinstallation depuis le coffre, le module retrouve les abonnements et vues. La sauvegarde du volume reste nécessaire pour retrouver les anciens articles. Arrêtez le portail avant d’utiliser l’outil OPML sur ce volume.
