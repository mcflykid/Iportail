# Migrer vers le rangement v1

## Migration automatique au démarrage

Lors d’une mise à jour, le serveur privé ou unique range automatiquement un volume historique avant d’ouvrir les écoutes. Le rôle public reste en lecture seule. La migration détient le verrou exclusif du volume. Arrêter les anciens outils et les instances qui ignorent ce verrou avant la mise à jour.

La migration vérifie la place disponible pour deux copies locales et les temporaires SQLite. Elle vérifie les empreintes des fichiers, l’intégrité des bases avec leur WAL et l’ouverture du coffre. Si le coffre utilise `COFFRE_CLE_FICHIER`, laisser son montage d’origine en place. Les liens symboliques, les liens physiques et les sous-montages sont refusés dans les données à copier.

La sauvegarde locale est conservée dans `.migration/avant-v1-<génération>/`, en dossiers `0700` et fichiers `0600`. Elle garde les chemins historiques et les mêmes protections que le volume. Elle est stockée sur le même disque. Conserver un [point de restauration chiffré sur un stockage séparé](sauvegarde-volume.md) pour la mise en production.

Le serveur lit l’ancien rangement tant que `stockage.json` est absent. Une fois le marqueur publié, il lit la génération désignée sous `v1/` et y reprend la disposition et ses révisions vers le coffre. Un marqueur illisible, une version future ou une génération manquante bloque le démarrage. En cas d’échec avant publication, le serveur vérifie le confinement des chemins historiques utilisés avant de reprendre sur l’ancien rangement. La cause du repli est signalée dans le journal et dans **Réglages → Général → Informations**. Une migration exige un verrou exclusif. Le serveur passe au verrou partagé après les reprises de démarrage.

Une relance après coupure reprend depuis l’ancien rangement si le marqueur est absent. En cas de manque de place, la migration libère les préparations automatiques abandonnées et les copies qui leur sont rattachées, puis recalcule la place disponible. Les démarrages qui trouvent un marqueur valide réutilisent sa génération. Un volume entièrement vide suit le parcours habituel de première installation.

## Préparer puis publier hors ligne

Arrêter le serveur privé ou unique et tous les outils d’écriture, notamment ceux de l’image d’origine qui ne connaissent pas le verrou. Les écritures compatibles prennent un verrou SQLite partagé. La migration exige le verrou exclusif et son fonctionnement doit être vérifié sur le système de fichiers de l’installation. Le rôle public reste en lecture seule et suit le changement de génération. Vérifier la marge disque pour l’archive, l’ancien et le nouveau rangement ainsi que les copies SQLite temporaires. Voir le [guide de sauvegarde](sauvegarde-volume.md) pour les clés séparées, les montages et les permissions.

```sh
DATA_DIR="$VOLUME_HISTORIQUE" node outils/migrer-volume.mjs \
  "$NOUVELLE_ARCHIVE" "$CLE_SAUVEGARDE" "$IMAGE_ORIGINE"
```

Si le coffre dépend d’une clé externe, renseigner `COFFRE_CLE_FICHIER` avec le montage d’origine. La commande sauvegarde l’ancien rangement, restaure cette archive vérifiée dans un espace privé et prépare la génération. Les chemins fixes sont déclarés dans `server/chemins-donnees.js`. Les fichiers inconnus gardent leur chemin relatif sous `.inconnus/`, sauf ceux déjà inclus dans un dossier déplacé entier. Atelier 3D garde la structure de son propre dossier. Les montages externes et la racine Fichiers gardent leur configuration.

Le renommage de `stockage.json` publie le rangement après synchronisation. Une relance avec un marqueur valide ne crée aucune seconde génération. Après interruption avant publication, le verrou est libéré à la fin du processus. Relancer avec un **nouveau nom d’archive** après vérification de l’état du volume et de l’espace libre. Conserver les préparations privées et les générations non référencées jusqu’au contrôle, car elles peuvent contenir des données sensibles. Les noms `.migration`, `v1` et `stockage.json` sont réservés.

## Activation commandée au démarrage

Pour un essai isolé avec une archive chiffrée, le fichier facultatif `deploiement/maintenance/rangement-v1.yaml` ajoute le service ponctuel `preparer-rangement` au profil local ou HTTPS. Avec `IPORTAIL_RANGEMENT=v1`, ce service crée l’archive, vérifie la copie et publie le marqueur. Compose attend sa réussite avant de lancer le serveur privé ou unique. Le serveur vérifie aussi la présence d’une génération valide, y compris au démarrage direct. Un rôle public reste en lecture seule et suit le marqueur. [Ordre de démarrage dans Compose](https://docs.docker.com/compose/how-tos/startup-order/)

Avant un essai, arrêter chaque écrivain de l’ancien volume. Conserver l’image d’origine et son ID local `sha256:…`. Construire l’image candidate sous un tag local propre à la révision testée. Les deux services utilisent ce tag, sans téléchargement ni reconstruction par Compose. Le service de préparation reçoit seul les montages de l’archive et de sa clé. Vérifier leurs chemins physiques sur l’hôte, y compris les alias de montage. Ils doivent être disjoints du volume Iportail et l’un de l’autre. Appliquer les permissions et conditions du [guide de sauvegarde](sauvegarde-volume.md). Prévoir en plus le stockage SQLite temporaire. Le profil de préparation borne son `/tmp` à 256 Mio. Si nécessaire, remplacer ce montage par un espace temporaire privé et dimensionné.

Renseigner dans l’environnement de la recette `IPORTAIL_IMAGE_CANDIDATE`, `IPORTAIL_IMAGE_ORIGINE`, `IPORTAIL_ARCHIVES_HOTE` et `IPORTAIL_CLE_SAUVEGARDE_HOTE`. Les deux derniers sont des chemins absolus sur l’hôte. Pour un coffre à clé externe, ajouter au service `preparer-rangement` le montage de cette clé en lecture seule et `COFFRE_CLE_FICHIER` pointant sur ce fichier dans le conteneur. Conserver le montage externe équivalent pour le service privé.

```sh
IPORTAIL_RANGEMENT=v1 docker compose -p recette-rangement \
  -f compose.yaml -f deploiement/maintenance/rangement-v1.yaml config --quiet
IPORTAIL_RANGEMENT=v1 docker compose -p recette-rangement \
  -f compose.yaml -f deploiement/maintenance/rangement-v1.yaml up -d
```

Utiliser le même nom de projet et le même volume fictif avant et après l’essai. En cas d’échec, lire le diagnostic du service ponctuel. Une fois la cause corrigée, relancer le profil. Le nom de l’archive est généré pour chaque tentative. Quand la préparation au démarrage publie le marqueur, le champ `archive` de `stockage.json` désigne exactement le fichier chiffré à conserver, dans le dossier d’archives. Les démarrages suivants reconnaissent la génération publiée et réutilisent le marqueur, sans créer de nouvelle archive.

## Retour à l’image d’origine

Après une migration automatique, copier le contenu de `.migration/avant-v1-<génération>/` vers un volume neuf et privé. Reprendre la génération indiquée dans `stockage.json`. Relancer sur cette copie l’image d’origine avec ses montages, dont la clé du coffre si elle est externe. Cette copie revient à l’état précédant la bascule. Conserver le volume migré avec les écritures ultérieures.

Arrêter les écrivains du candidat. Si des écritures ont eu lieu depuis la bascule, sauvegarder également le volume migré avec l’outil de l’étape 3 et le garder à part. Restaurer l’archive d’origine vers un volume neuf, puis relancer l’image binaire d’origine avec les points de montage habituels. La restauration revient à la date de l’archive. Les écritures ultérieures restent dans le volume migré et son archive.

Pour revenir à l’image d’origine après un essai Compose, conserver la référence `archive` du marqueur, restaurer à part et relancer l’image d’origine avec le volume restauré et sa configuration antérieure. Le retrait de `IPORTAIL_RANGEMENT=v1` laisse le marqueur actif sur le volume migré.

Pour transférer les accès du coffre vers un volume neuf, suivre la procédure [réinstaller depuis un export du coffre](installation.md#réinstaller-depuis-un-export-du-coffre). La migration de rangement conserve le volume et ses données à l’identique.

## Préparer une mise à jour depuis la 0.2.35

1. Exportez le coffre depuis Réglages avant la mise à jour. Pour transférer aussi le compte d’origine et son second facteur, faites également l’export avec l’outil administrateur sur le volume arrêté.
2. Faites une sauvegarde chiffrée complète du volume avec l’image d’origine. Conservez séparément sa clé et la configuration de l’hôte, notamment les montages externes et les origines d’intégration autorisées.
3. Sur une instance isolée et un volume distinct, vérifiez l’aperçu puis l’import du coffre. Un conflit suspend l’import. Restaurez également la sauvegarde complète dans un autre volume vide. Contrôlez les pages, les widgets dans leur ordre, les réglages privés, la connexion avec le second facteur et le journal avant toute écriture dans le coffre actif.

| Copie produite en 0.2.35 | Données reprises |
| --- | --- |
| Coffre depuis Réglages | Entrées présentes et portables, dont les accès d’intégration et les choix d’apps. Le compte cible est conservé. |
| Coffre de l’outil administrateur | Mêmes entrées et, s’il est dans le coffre, compte d’origine avec son empreinte de mot de passe et son second facteur. Pour le reprendre, importez hors ligne sur un volume neuf avant le premier démarrage. |
| Sauvegarde chiffrée du volume | Disposition historique, réglages du volume, coffre, compte et journal présents au moment de la sauvegarde. Les chemins montés depuis l’hôte se remettent à part. |

En 0.2.35, la disposition des pages et des widgets est stockée hors du coffre, comme le journal. Les deux exports portables de cette version ne contiennent donc pas ces données. La disposition récupérée depuis le volume est reprise dans le coffre par la nouvelle version. Après ce démarrage, créez un nouvel export portable pour inclure la disposition courante. Gardez la sauvegarde complète pour le journal, les anciennes révisions et les autres données du volume.

La recette sur données fictives s’exécute dans un clone contenant le commit historique `4b06298029fec891dba667d17154f822bcd481d9` avec `node --test test/exemples/coffre-portable/reprise-0235.mjs`. Elle extrait ce commit dans un dossier temporaire et n’écoute que sur la boucle locale.

## Accès d’intégration fournis par le serveur

Au démarrage, les accès configurés pour Xbox, PlayStation, Freebox, Hue, AiDot, MyElectricalData et les flux RTSP nommés sont repris dans le coffre lorsqu’ils y manquent. La reprise accepte les variables directes et leurs fichiers montés `*_FILE`. Elle garde les valeurs déjà saisies dans le coffre. Les montages et les listes d’origines autorisées restent sous le contrôle de l’exploitant.

Vérifier l’export et l’import sur un volume d’essai avant de retirer les doublons de la configuration du conteneur. Conserver une sauvegarde chiffrée et la configuration antérieure pour le retour arrière. Iportail lit les sources montées et laisse leurs fichiers à l’exploitant.

## Alias privés Maison

Au démarrage du rôle privé ou unique, Iportail reprend le fichier historique des alias Lumières du rangement actif dans le coffre. Il compare l’empreinte du contenu relu avec celle du fichier et synchronise la copie chiffrée avant le retrait du fichier. Si une copie différente existe, si la source est invalide ou si le coffre est inaccessible, le fichier historique reste en place. Vérifiez le stockage avant de relancer. Aucune valeur d’alias ne paraît dans le diagnostic. Les alias repris entrent dans le fichier portable du coffre.

## Disposition et réglages privés

Iportail enregistre la disposition complète dans le coffre du rôle privé ou unique. Il vérifie son empreinte en relisant le coffre sur disque avant de remplacer `disposition.json` par la projection publique. Les pages, liens et réglages privés restent dans le coffre. Le rôle public utilise une capsule météo chiffrée et une clé locale distincte en `0600` pour faire le même relevé sans publier les coordonnées exactes. Les anciennes copies locales de disposition deviennent des fichiers `disposition-*.json.enc` après relecture de leur contenu. Les fichiers historiques restent pris en charge jusqu’à 2 Mio. Si la relecture échoue, Iportail conserve la source et interrompt la reprise. Quand la disposition dépend du coffre, une mauvaise clé laisse le coffre à son emplacement. Rétablissez la clé d’origine et redémarrez.

Iportail reprend également les anciennes dispositions et révisions restées à la racine d’un volume passé en v1 ou dans une génération abandonnée avant la bascule. Il les conserve, après relecture, comme copies chiffrées `disposition-origine*.json.enc` ou `disposition-v1-*.json.enc` sous les sauvegardes actives. L’aperçu d’un import refuse une disposition historique différente avant toute écriture. La protection de l’emplacement du coffre s’applique dès l’import, avant la création de la projection. La clé météo n’apparaît à son chemin définitif qu’une fois écrite et synchronisée.

Avant le premier démarrage avec ce changement, conserver une sauvegarde réalisée avec l’image d’origine. Pour revenir à cette image, arrêter les écritures et restaurer cette sauvegarde sur un volume séparé selon le [guide du volume](sauvegarde-volume.md). La disposition complète et son historique d’origine se trouvent dans cette sauvegarde. Les modifications faites depuis le premier démarrage restent disponibles dans le coffre et le volume de la nouvelle image.


## Mentions légales

Au démarrage du rôle privé ou unique, le texte publié des mentions légales est validé, enregistré dans le coffre et relu avant de publier sa copie normalisée. Le rôle public utilise cette copie en lecture seule. Sur un volume neuf, le redémarrage après import la recrée à partir du coffre. Après un changement manuel de `mentions-legales.json`, redémarrez avant d’exporter le coffre.

Une source locale présente mais invalide bloque l’import des mentions. Elle reste en place pour contrôle. Pour revenir à l’image antérieure, restaurez une [sauvegarde du volume d’origine](sauvegarde-volume.md). Cette image lit une copie normalisée jusqu’à 200 Kio. Pour les copies plus grandes, restaurez le fichier de mentions depuis la sauvegarde d’origine.


## Connecteurs personnalisés

Au démarrage, Iportail reprend dans le coffre les définitions de connecteurs valides du dossier `catalogue/`. Il contrôle l’empreinte du lot relu dans le coffre et l’identité des fichiers avant leur retrait. Les fichiers non reconnus restent sur le volume. Une reprise interrompue peut être relancée. L’export reprend aussi les définitions locales ajoutées pendant que le serveur tourne et leur associe leurs accès. Il emporte jusqu’à 64 définitions et 192 Kio de catalogue compact. Réglages et l’outil du conteneur indiquent le nombre de définitions et d’accès laissés sur l’installation d’origine. L’import ajoute les nouveaux identifiants et vérifie ceux déjà configurés.

Une image antérieure a besoin des fichiers originaux. Pour un retour, arrêtez les écritures et restaurez la [sauvegarde du volume d’origine](sauvegarde-volume.md) sur un volume séparé.


## Fiches de filament de l’Atelier 3D

Quand l’Atelier est actif, son lecteur reprend les réglages des fiches de `private/fiches-filament.json`. Il vérifie d’abord les photos sur le volume, puis la relecture du coffre. Une reprise interrompue garde le JSON d’origine. Ce fichier est retiré après vérification. Une fiche reste modifiable si sa photo manque ou est endommagée. Si une installation de destination possède encore le JSON historique, l’aperçu signale un conflit, y compris si l’Atelier est désactivé.

Pour revenir à l’image antérieure, restaurez une [sauvegarde du volume d’origine](sauvegarde-volume.md). Cette image retrouve les fiches et les photos d’avant la reprise dans le JSON d’origine.

Avant de mettre à jour l’image, créez la [sauvegarde chiffrée du volume](sauvegarde-volume.md). Pour revenir à une image qui lisait le JSON des alias, restaurez cette archive sur un autre volume selon la procédure ci-dessus. Vérifiez les groupes de lampes et le rattachement de leurs relevés avant de reprendre l’exploitation. Gardez à part la sauvegarde du volume après migration si des écritures plus récentes doivent être préservées.

## Favoris, styles et liens Fichiers

Au démarrage, le rôle privé ou unique reprend les réglages et les liens de partage de Fichiers dans le coffre. Chaque fichier original est relu, comparé à la valeur chiffrée, puis retiré. En cas d’échec, gardez la source, consultez le diagnostic et relancez après correction. La reprise conserve les identifiants, échéances et compteurs des liens.

Pour revenir à une image qui lisait les deux fichiers JSON, restaurer l’archive du volume créée avant la mise à jour dans un volume neuf. Garder à part l’archive des données plus récentes. Remettre le montage des médias et vérifier un dossier favori, un style et un lien de l’archive avant de remettre cette image en service.

## Abonnements et vues Actualités

Au premier démarrage du module privé, Iportail reprend les abonnements, leur ordre, les catégories et les vues enregistrées dans le coffre. Il vérifie la copie chiffrée avant de remplacer les URL de flux dans SQLite et de nettoyer son journal. La base conserve les identifiants, les articles, les favoris et l’historique de lecture. Les redirections conservées localement sont chiffrées et se reconstruisent lors des collectes.

Avant la mise à jour, sauvegardez le volume à froid. Pour revenir à une image qui lisait les URL dans SQLite, restaurez cette archive d’origine sur un autre volume selon la procédure ci-dessus. Gardez le volume récent à part. Après une réinstallation depuis le coffre, le module retrouve les abonnements et vues. La sauvegarde du volume reste nécessaire pour retrouver les anciens articles. Arrêtez le portail avant d’utiliser l’outil OPML sur ce volume.

## Choix d’apps du catalogue

Le démarrage privé vérifie et reprend les apps installées ou désactivées dans le coffre avant de retirer l’ancien fichier d’état. Les modifications suivantes sont chiffrées. Après une restauration, redémarrez Iportail pour appliquer ces choix. Les paquets doivent être présents dans l’image et `MODULES_DESACTIVES` reste prioritaire.

En cas de retour à une image qui lisait le JSON du catalogue, restaurez une copie de la sauvegarde du volume créée avant cette reprise. Vérifiez le catalogue, les apps natives et les paquets optionnels avant de reprendre l’exploitation.

## Compte Anycubic de l’Atelier 3D

Le démarrage privé vérifie et reprend le fichier historique du compte Anycubic dans le coffre. Après relecture et contrôle d’empreinte, il retire l’ancien fichier. En cas de conflit, le fichier historique reste en place et un diagnostic indique la reprise à vérifier. Le lecteur reçoit les identifiants par un canal réservé et confirme les mises à jour après écriture dans le coffre.

Après réinstallation, redémarrez Iportail et vérifiez le compte dans l’Atelier. Le lecteur renouvelle sa session. Pour reprendre avec une image qui lisait le fichier historique, restaurez une copie de la sauvegarde chiffrée créée avant la mise à jour. Les certificats MQTT suivent la procédure de l’Atelier.

## Compte administrateur

Avant la mise à jour, sauvegardez le volume, gardez sa clé de coffre et vérifiez que le mot de passe et le second facteur du compte sont disponibles. Le démarrage privé vérifie et reprend `auth.json` dans le coffre avant de retirer l’ancien fichier. Il s’interrompt en cas de copie différente ou de coffre illisible. Le compte et les sessions restent utilisables après une reprise réussie.

Pour reprendre avec une image qui lisait encore `auth.json`, restaurez la sauvegarde chiffrée antérieure sur un autre volume selon la procédure ci-dessus. Gardez le volume plus récent et son archive jusqu’au contrôle. Un ancien instantané retrouve l’état des codes de secours à la date de cette sauvegarde.


## Matériel client de l’Atelier 3D

Le profil client et le lot MQTT que l’Atelier a déjà rangés dans le coffre sont inclus dans le fichier portable v2. Pour finir la reprise des fichiers historiques sur l’installation source, démarrer l’Atelier et vérifier son état avant d’exporter. L’import enregistre le matériel avec les autres ajouts dans le coffre chiffré de la cible. Au redémarrage, l’Atelier prépare les fichiers nécessaires au lecteur dans son espace temporaire privé.

Pour annuler un import, revenir au volume cible d’avant l’import ou restaurer sa sauvegarde sur un autre volume. Pour revenir à une image antérieure qui lisait les fichiers historiques, utiliser la sauvegarde chiffrée faite avant leur reprise, avec l’image correspondante. Conserver les montages explicites et leurs fichiers à part.
