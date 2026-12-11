# Atelier 3D

L’application s’ouvre depuis **Appareils** dans la Bibliothèque privée. L’interface de suivi, les ressources et les routes exigent une session Iportail. La barre d’accueil du portail ferme l’application en plein écran.

## Configuration du Cloud

Le volume du lecteur est le sous-dossier `atelier3d` du répertoire de données Iportail. Iportail reprend les identifiants historiques de `private/anycubic-account` dans le coffre. Le lecteur réutilise `private/account-session.json` pour sa session renouvelable. Dans **Atelier 3D → Réglages → Compte Anycubic**, l’administrateur peut associer ou remplacer le compte. Le fournisseur valide les identifiants avant leur enregistrement côté serveur. Les identifiants sont fournis au lecteur par un canal privé et figurent dans l’archive chiffrée du coffre. **Reconnecter le compte** utilise les identifiants déjà enregistrés, y compris si le catalogue est vide. **Dissocier le compte** demande de saisir `DISSOCIER`. L’Atelier arrête le lecteur et efface les identifiants, la session, la préférence d’imprimante et les jetons de repli enregistrés. Les archives locales et le matériel MQTT restent sur le volume. Une nouvelle association explicite permet de reprendre les lectures Cloud. Ces actions exigent une session réelle, la même origine et le jeton CSRF du portail. Le lecteur ne consulte ni processus, ni fichiers, ni journaux d’Anycubic Slicer Next.

Les Réglages affichent la version Iportail, la dernière actualisation du catalogue et la dernière tentative Cloud. Une seule Kobra S1 est sélectionnée automatiquement. Si le catalogue en contient plusieurs, le choix dans **Imprimante suivie** s’applique au lecteur partagé et reste mémorisé pour le compte courant. Les cartes Kobra et ACE affichent les heures de chaque mesure et ajoutent la date pour les relevés des jours précédents.

Dans **Atelier 3D → Réglages → Avancé → Certificats MQTT**, **Récupérer les certificats** installe les trois fichiers MQTT. Si les certificats sont absents, le suivi propose aussi cette action. **Remplacer** relance le téléchargement des trois fichiers et affiche la date du lot installé. L’installation exige une session Iportail, la même origine et le jeton CSRF.

Les trois certificats et le profil de signature HTTP sont conservés dans le coffre chiffré d’Iportail. La récupération utilise la source HTTPS figée et ses empreintes SHA-256. Les redirections sont refusées, la taille et la durée sont bornées et un profil existant est conservé. Le lecteur reçoit les éléments par des fichiers d’exécution privés hors du volume, dans un dossier de mode 0700, avec des fichiers de mode 0600 retirés à son arrêt. Les valeurs ne passent pas dans l’environnement du lecteur.

L’Atelier relance son lecteur Python après l’installation pour recharger le profil et ouvrir l’abonnement MQTT dès que le compte et l’imprimante sont disponibles. La relance repart avec de nouveaux relevés. Le choix manuel est conservé dans le volume privé et restauré après vérification du catalogue du compte courant. La dissociation, une nouvelle association ou le retrait de l’imprimante d’un catalogue reçu effacent le choix. L’Atelier suit alors automatiquement une Kobra unique et demande de choisir si plusieurs restent disponibles. Une lecture Cloud en échec ou une machine en double ne fait pas perdre la préférence. Si l’enregistrement échoue, l’Atelier signale l’échec et garde la sélection actuelle. La lecture HTTP fonctionne en l’absence des certificats.

Le lecteur accepte les chemins personnalisés `ANYCUBIC_CLIENT_FILE` et `ANYCUBIC_MQTT_DIR` pour des fichiers montés à l’avance. Ces montages restent indépendants du coffre et excluent la récupération par le bouton et par l’outil.

Dans le conteneur privé actif, sous le compte du portail, l’outil d’administration non interactif utilise le même installateur que le bouton via un socket Unix privé. Sa sortie indique uniquement si l’opération a abouti.

```sh
node outils/atelier3d-certificats.mjs --installer
```

Au premier démarrage, les fichiers gérés sous `private/vendor` sont importés dans le coffre. Le lecteur ne retire que les fichiers dont le contenu correspond à l’entrée relue dans le coffre. Une interruption, un lot incomplet ou des empreintes différentes laissent les fichiers concernés disponibles pour vérification. Dans ce cas, le bouton et l’outil peuvent récupérer un nouveau lot. La migration reprend au prochain démarrage si les empreintes des fichiers restants correspondent.

Si le groupe ou d’autres utilisateurs peuvent modifier un dossier historique, par exemple un dossier Atelier en `0775`, la migration est différée. Les fichiers restent en place et le lecteur utilise les éléments disponibles dans le coffre. **Réglages → Journal** et le journal du serveur signalent les droits trop ouverts. L’Atelier affiche aussi le motif quand aucun lot MQTT n’est installé. Une fois les droits corrigés, la migration reprend au démarrage suivant. Un profil HTTP seul déjà repris peut servir à la consultation sans MQTT. Pour un contrôle après mise à jour, vérifier d’abord `/health`. Si le matériel doit être récupéré à nouveau, utiliser **Récupérer les certificats** ou l’outil d’administration.

Pour pouvoir revenir à une version qui attend des fichiers sous `private/vendor`, réaliser une sauvegarde chiffrée du volume et conserver la clé du coffre selon le guide de sauvegarde avant la mise à jour. Pour revenir en arrière, arrêter Iportail et restaurer cette sauvegarde dans un volume de retour distinct, avec l’image correspondante. Une ancienne version ne sait pas lire la nouvelle entrée MQTT. [Guide de sauvegarde du volume](../../docs/sauvegarde-volume.md)

Dans le conteneur, l’installateur du module fournit Python et ses dépendances. Pour lancer Iportail hors conteneur, installer `serveur/requirements.txt` dans un environnement virtuel et configurer `ATELIER3D_PYTHON` vers son interpréteur. Le lecteur exige **Python 3.11 ou plus récent** : les versions épinglées de `multidict` et `pycparser` l’imposent, comme `asyncio.timeout` dans le code. L’image utilise CPython 3.14. Avec une version plus ancienne, le lecteur s’arrête dès son lancement et le journal du portail indique `python_trop_ancien`.

L’interface indique pour chaque mesure sa source et son heure de réception. Le lecteur regroupe les demandes des navigateurs et espace les lectures HTTP d’au moins 60 secondes. **Actualiser** relit l’état disponible, y compris les messages MQTT reçus entre deux lectures HTTP. Les mesures omises gardent leur heure d’origine. Dès cinq minutes, elles sont signalées comme anciennes. Un refus de session archive les données précédentes. Un modèle ACE inconnu peut présenter les mesures reçues, avec son modèle indiqué comme non confirmé. L’interface distingue un inventaire inconnu, invalide et explicitement vide.

En surface des Réglages, une ligne résume la connexion : « Connexion : bonne » quand le compte, les certificats et l’abonnement répondent, sinon ce qu’il faut vérifier. Dans **Réglages → Avancé → Connexion et suivi**, l’Atelier distingue le chargement des certificats, la session du compte, l’abonnement au broker et l’état de la Kobra. Le dernier relevé MQTT correspond à la réception d’un rapport qui a renseigné au moins une mesure. Pendant une impression, cinq minutes sans relevé depuis la détection du début d’impression, l’abonnement ou le dernier rapport font apparaître « Flux MQTT muet ». Au repos, en pause ou hors ligne, l’état de l’imprimante explique la situation. Le silence MQTT ne change pas la source ni l’horodatage des anciennes mesures.

La rubrique **Maintenant** montre les mesures et les consignes thermiques lorsqu’elles sont transmises. Les courbes couvrent les deux dernières heures suivies par le lecteur actif, à un relevé par minute et par mesure. Elles sont réinitialisées si la sélection, le compte ou le lecteur change. Les périodes sans mesure interrompent le trait.

Pour désactiver l’application, ajouter `atelier3d` à `MODULES_DESACTIVES`. Pour une construction sans Atelier 3D, omettre son dossier avant la construction de l’image. L’application devient indisponible dans la Bibliothèque et ses routes privées sont retirées. Une icône native placée précédemment reste masquée tant que le module est absent.

## Appareil et commandes d’impression

L’Atelier est en lecture seule par défaut pour les actions sur l’imprimante. Pour activer les commandes, configurer `ATELIER3D_COMMANDES=1` dans l’environnement de l’instance privée puis redémarrer cette instance. Avec le Compose fourni, définir la valeur dans l’environnement transmis à Compose. Une valeur différente de `1` retire les commandes. Une session administrateur réelle est requise.

**Résumé → Appareil** regroupe les températures et leurs consignes, la ventilation, l’éclairage, la vitesse et les actions d’impression. Sur une Kobra S1 au micrologiciel 2.7.2.7 qui annonce le pilotage des axes, le retour à l’origine et la libération des moteurs demandent confirmation. Un déplacement exige aussi un axe référencé et sa position récente (moins de 15 secondes). Certaines machines ne renvoient aucune coordonnée. Après une perte de suivi, le résultat reste incertain et aucun ordre ne repart automatiquement.

La consultation des réglages IA demande une lecture explicite à la machine au repos. Les calibrations, les modifications IA et l’installation de micrologiciel attendent une qualification matérielle. Dans **Caméra**, le zoom et la capture PNG utilisent l’image du direct. **Timelapses** affiche les métadonnées si la machine a transmis une liste. **Notes du micrologiciel** indique la phase et le pourcentage lorsqu’ils sont disponibles pour la Kobra ou l’ACE.

L’Atelier propose **Mettre en pause** pendant l’impression et **Reprendre** pendant une pause confirmée. **Arrêter** est disponible pendant ces deux phases, ainsi qu’au préchauffage et au nivellement. Ces actions exigent un relevé récent. La confirmation indique la Kobra sélectionnée. Pour arrêter définitivement l’impression, choisissez le bouton rouge **Arrêter l’impression**. L’autorisation est liée à la tâche et expire après une minute. Le lecteur vérifie de nouveau le détail Cloud avant d’envoyer l’ordre. Le **Journal des commandes** (Réglages → Avancé) indique si la demande a été reçue par Anycubic, a été écartée, ou a un résultat incertain. Le suivi indique l’état constaté de la machine. En cas de réponse ambiguë, l’Atelier laisse le résultat incertain et ne renvoie pas l’ordre automatiquement.

## Séchage manuel de l’ACE

Dans **ACE et filaments**, le bouton apparaît lorsque la Kobra S1 sélectionnée est au repos et qu’un relevé récent identifie un ACE Pro ou ACE 2 Pro unique et son état de séchage. La température est fixée à **45 °C**. Choisissez le préréglage court (30 minutes), le préréglage standard (60 minutes) ou la durée dans les réglages ACE. Un clic sur **Démarrer le séchage** ou **Arrêter le séchage** envoie immédiatement la demande. Le bouton propose l’action inverse dès que le relevé indique le nouvel état. Avant l’envoi, le lecteur relit les états Cloud de l’imprimante et du boîtier. Le journal indique la réponse à la demande. Seul le relevé de séchage confirme l’état du boîtier.

## Charger ou décharger le filament ACE

Dans **ACE et filaments**, choisissez une bobine identifiée pour charger son filament. Si un filament est déjà chargé, le lecteur propose de décharger l’emplacement que l’ACE indique. La Kobra doit être en ligne, au repos, avec un seul boîtier identifié et hors séchage. La confirmation, d’un seul bouton, rappelle que la buse chauffe automatiquement et qu’un mouvement va suivre. La température est choisie par la Kobra. Le prévol et la confirmation sont liés à la bobine et au trajet observé.

L’accusé Cloud figure dans le journal. Le lecteur attend un rapport de fin cohérent avec le mouvement et l’emplacement avant d’afficher la fin et de permettre un autre mouvement. Si la fin reste inconnue après quinze minutes, un détail Cloud frais qui confirme le retour au repos et l’emplacement chargé peut libérer le verrou. L’issue du mouvement reste affichée comme non confirmée. Un refus Cloud explicite libère le verrou immédiatement. Aucun ordre supplémentaire ni renvoi n’est automatique.

### Remplacement automatique

**ACE et filaments** indique le dernier état de remplacement automatique déclaré par le boîtier. Quand les commandes sont activées, un ACE Pro ou ACE 2 Pro unique et une Kobra au repos permettent d’agir sur un état frais et explicite. L’appui envoie la demande sans dialogue ; le bouton propose ensuite l’état inverse. Le lecteur revérifie l’état avant l’ordre. Le journal indique l’accusé d’Anycubic. Le relevé suivant affiche l’état déclaré, et le comportement de la machine en fin de bobine reste à vérifier sur matériel.

### Emplacement sans RFID

Sur une Kobra au repos avec un ACE unique, **Configurer un emplacement** propose les bobines manuelles identifiées par un relevé frais et hors du trajet chargé. Choisissez un emplacement puis l’un des quatre profils proposés, PLA ou PETG en noir ou blanc. Vérifiez le profil choisi : **Configurer la bobine** envoie la demande sans dialogue, et un autre profil peut être appliqué ensuite. Le lecteur refuse une bobine RFID ou une identification inconnue et revérifie le boîtier et l’emplacement avant l’ordre. La carte affiche le dernier profil relevé par la machine.

## Fonctions de l’atelier historique

| Fonction historique | Dans cette version |
| --- | --- |
| Maintenant et état de l’imprimante | Kobra S1 sélectionnée, état, buse et plateau. Pendant une impression, le résumé affiche la progression, le temps restant estimé et les couches lorsqu’Anycubic les communique. Une source limitée au catalogue est signalée. |
| Impression suivie | Nom du fichier, durée écoulée et fin estimée à partir de l’heure du relevé. La chronologie contient les phases observées pour la tâche courante. L’aperçu privé est disponible si le Cloud transmet un PNG compatible de son stockage documenté. |
| Commandes de suivi | Pause, reprise et arrêt après activation et confirmation. |
| ACE et filaments | Boîtiers distincts, température, humidité et état de séchage lorsqu’il est transmis. Chaque emplacement remonte sa matière, ses couleurs et le pourcentage ACE 2 Pro qualifié. Un emplacement explicitement vide masque les attributs de la bobine retirée. |
| Association du compte | Dans l’Atelier privé, avec réutilisation du compte historique et renouvellement côté serveur. |
| Parc et mur | Sélection d’une Kobra S1 parmi les modèles compatibles du catalogue, dans les Réglages. |
| Profils, RFID détaillé, photos et fiches filament | Indisponibles dans le suivi. |
| Historique des impressions | Consultation paginée des tâches remontées par Anycubic pour la Kobra sélectionnée, avec statut, date et durée lorsque ces champs sont disponibles. Recherche par nom et état sur une plage de 20, 100 ou 200 fiches récentes. Le texte cherché reste dans le navigateur. Les bornes de dates et les raccourcis 7 ou 30 jours filtrent les tâches. La galerie montre les aperçus disponibles. Une note de 1 à 5 est conservée pour le compte, la machine et la tâche. La fiche privée indique le résultat, les durées, la masse totale et le code d’erreur lorsque ces valeurs sont qualifiées. Elle peut montrer un aperçu PNG du stockage documenté. Chaque page peut être réutilisée pendant une minute. |
| Statistiques | Nombre d’impressions, temps cumulé et filament utilisé, selon les compteurs transmis par le détail Cloud. |
| Tendances | Sur 7 ou 30 jours UTC, nombre et durée connue des impressions terminées ou arrêtées, par date de début. La lecture inspecte au plus 200 fiches Cloud et s’arrête si les dates décroissantes couvrent déjà la période. Une période partielle est signalée. La buse et le plateau ont chacun un minimum et un maximum par jour, issus des températures échantillonnées par le lecteur. L’export CSV reprend la période, les agrégats et leur couverture. Les extrêmes de température sont conservés dans le volume privé pendant 30 jours, pour 16 couples compte/imprimante au maximum, même après redémarrage du lecteur. |
| Vidéo directe | Agora sur la Kobra S1 sélectionnée, dans la visionneuse privée, une seule à la fois. Un flux de type Kinesis est reconnu et annoncé comme non pris en charge, sans nouvelle tentative. Les autres échecs d’ouverture (accès vidéo absents, refus ou réponse inattendue) ont chacun leur message. Après une session ouverte sans image, la visionneuse liste les étapes de démarrage annoncées par l’imprimante (demande acquittée, vidéo initialisée, canal rejoint, envoi démarré ou échec). Seuls des identifiants d’étapes fixes quittent le lecteur, jamais un jeton, un canal ni un identifiant de demande. |
| Timelapses | Indisponibles dans le suivi. |
| Bibliothèque Cloud | Consultation des dossiers, des fichiers paginés et du quota du compte. |
| Lancement Cloud | Lancement d’un fichier `.gcode` qualifié sur une Kobra S1 sélectionnée au repos, après confirmation du plateau et des bobines. |
| Stockage interne et clé USB | Navigation sur l’imprimante sélectionnée, aperçus PNG et JPEG si disponibles et suppression confirmée. |
| Lancement depuis l’imprimante et réimpression Cloud | Prévol d’un fichier interne, d’un G-code USB ou d’un G-code associé à une tâche terminée ou arrêtée. |
| Entretien | Carnet d’entretien de l’imprimante suivie dans Réglages, avec rappels, interventions, pièces montées et guide Kobra S1. |
| Axes, chauffe, ventilateurs et réglages de machine | Indisponibles dans le suivi. |
| Notes de version du micrologiciel | Lecture seule dans Réglages ; voir ci-dessous. L’installation d’un micrologiciel reste indisponible. |
| Discord et notifications | Indisponibles dans le suivi. |

## Caméra Agora

**Afficher la caméra** ouvre la vidéo de la Kobra S1 sélectionnée lorsqu’elle est en ligne. Seule la vidéo est reçue. Le navigateur n’active ni la caméra ni le microphone de l’appareil qui affiche le portail. Une vraie session administrateur est nécessaire. Le flux reste disponible quand `ATELIER3D_COMMANDES` est à `0` ou absent. Le serveur dispose uniquement des ordres Anycubic 1001 et 1002 dédiés à la caméra.

Une seule visionneuse peut être active dans l’Atelier. Fermer la fenêtre, quitter la page ou changer de Kobra arrête la réception et demande l’arrêt au serveur. En l’absence de présence de la page, le serveur arrête le flux après 50 secondes. Une visionneuse ne dépasse pas trois minutes. En cas d’arrêt non confirmé, le lecteur retente l’arrêt et réserve le flux jusqu’à l’accusé. Le journal conserve les événements de démarrage et d’arrêt et leur état. Une coupure du conteneur ou du réseau peut empêcher la confirmation de l’arrêt côté Anycubic.

Le SDK Agora 4.24.10 est servi localement et vérifié par SHA-384 et SRI. La politique réseau du document privé de la visionneuse autorise HTTPS et WSS vers les sous-domaines de `agora.io`, `sd-rtn.com`, `rtnsvc.com` et `rtesvc.com`. Le navigateur contacte directement Agora pour la signalisation et la vidéo WebRTC. Agora voit l’adresse IP et les paramètres de connexion nécessaires au flux. Le SDK ne publie aucun média local et l’envoi de ses journaux est désactivé. Les paramètres temporaires du flux sont transmis à la visionneuse en mémoire et ne sont ni affichés ni persistés. [Exigences réseau Agora](https://docs.agora.io/en/realtime-media/rtc/reference/firewall)

## Dépôt d’un fichier dans le Cloud

Avec `ATELIER3D_COMMANDES=1`, **Fichiers Cloud → Envoyer un fichier** permet à l’administrateur de déposer un fichier texte G-code jusqu’à 100 Mio dans le dossier Racine. Les lectures de fichiers sont disponibles en lecture seule. Le lecteur valide le nom et le contenu avant de réserver le quota Cloud. Le transfert s’effectue vers l’hôte exact de stockage accepté pour les fichiers. L’indexation et la libération de la réservation font l’objet de réponses distinctes.

Un seul dépôt est traité à la fois. Un même fichier pour le même nom et le même contexte de session est reconnu pendant cinq minutes. En cas de résultat incertain, l’Atelier invite à vérifier le dossier Racine.

Quand l’imprimante sélectionnée est en ligne et au repos, **Envoyer et préparer l’impression** enchaîne le dépôt et le prévol du fichier effectivement indexé. **Annuler la préparation** est disponible pendant le dépôt et le prévol. Le dépôt peut se terminer dans Racine après cette annulation. Aucun ordre d’impression ne part à cette étape. Si le G-code n’est pas encore associé, attendez qu’il apparaisse dans Racine pour préparer l’impression depuis la bibliothèque.

Après le prévol, le dialogue affiche le fichier, l’imprimante et les bobines. Pour lancer, cochez le contrôle du plateau et saisissez `PLATEAU DÉGAGÉ`. Le serveur contrôle la confirmation et revérifie l’état avant l’ordre. Le bouton **Annuler** ferme le dialogue sans envoyer d’ordre.

Le prévol ajoute un avis consultatif lorsque le reste mesuré d’une bobine (pourcentage qualifié de l’ACE 2 Pro, sur une bobine supposée de 1 kg) est inférieur au besoin du fichier, relais compris quand le remplacement automatique est actif. L’avis ne bloque pas le lancement, qui exige toujours la confirmation habituelle. Le contrôle du quota Cloud se fait avant la réservation du dépôt.

## Aperçus et téléchargement des fichiers Cloud

**Fichiers Cloud** propose un aperçu PNG lorsqu’une miniature est annoncée ou qu’un G-code associé peut être vérifié. **Télécharger** enregistre l’original depuis la session privée. L’Atelier transmet les octets en flux et conserve son nom lorsqu’il est accepté par le navigateur. Les adresses signées restent dans le lecteur.

Chaque requête utilise la référence de la page autorisée. Le téléchargement est limité à 128 Mio, à une taille annoncée cohérente et à un transfert simultané. Pour les deux lectures, le lecteur admet l’hôte de stockage Anycubic documenté, avec TLS, résolution publique vérifiée et sans redirection. Une origine inconnue, un aperçu lié à un autre fichier ou un écart de taille est refusé.

## Gestion des fichiers Cloud

Avec `ATELIER3D_COMMANDES=1`, **Gérer** permet de renommer, déplacer ou supprimer un fichier à la fois. Le renommage conserve l’extension d’origine. Un déplacement vise un autre dossier répertorié dans le compte. Le parcours de déplacement ne propose pas Racine comme destination. Après avoir vérifié le fichier et la modification proposée, confirmez. La suppression se confirme par le bouton rouge **Supprimer le fichier**.

Le lecteur relit le catalogue avant l’écriture et refuse un fichier ou un dossier modifié depuis la préparation. Le journal enregistre l’accusé de réception. La bibliothèque est actualisée après la demande. En cas de réponse ambiguë, vérifiez le dossier avant un nouvel essai. Ces actions ne transmettent aucun ordre à l’imprimante.

## Stockage interne et clé USB

Dans **Fichiers**, utilisez **Source des fichiers** pour sélectionner le stockage interne ou la clé USB de la Kobra S1. Le mode lecture consulte le cache disponible. Pour actualiser la liste ou les aperçus, activez les commandes avec une imprimante en ligne et une connexion MQTT active. Le lecteur envoie la demande via Anycubic et attend le rapport MQTT correspondant. Les réponses et les fichiers restent dans l’Atelier privé.

Avec `ATELIER3D_COMMANDES=1`, la suppression d’un fichier se confirme par le bouton rouge **Supprimer le fichier**. Le serveur relit le dossier et vérifie que l’imprimante est au repos avant d’envoyer l’ordre. Le journal conserve l’issue, sans nom de fichier. Vérifiez le dossier après un résultat incertain.

**Préparer l’impression** accepte les fichiers `.gcode` et, dans le stockage interne de la Kobra S1, les fichiers `.gcode.3mf`. Le prévol relit le dossier, demande les métadonnées du fichier et vérifie le modèle et les filaments. Le lancement est indisponible si le firmware transmet seulement une miniature ou si les bobines ne peuvent pas être associées au fichier.

Dans une fiche terminée ou arrêtée de l’**Historique**, **Préparer la réimpression** retrouve le G-code Cloud associé à la tâche. Le lecteur vérifie les identifiants de la tâche et du G-code et actualise l’état de l’imprimante. Pour ces deux parcours, vérifiez la source, le fichier, l’imprimante et les bobines, cochez le contrôle du plateau et saisissez `PLATEAU DÉGAGÉ`. Le serveur revérifie le plan avant d’envoyer une seule demande et inscrit son résultat au journal.

## Originaux archivés

Dans une fiche terminée ou arrêtée, ouvrez **Originaux archivés**. Vous pouvez y déposer depuis votre appareil un fichier `.gcode` ou `.gcode.3mf`, télécharger un original et retirer une copie après confirmation. Chaque copie est liée au compte Anycubic, à l’imprimante et à l’impression. Les fichiers restent dans le volume privé d’Iportail sous `private/originaux` et font partie de sa sauvegarde. Aucun fichier archivé n’est envoyé à Anycubic ou utilisé pour lancer une impression.

L’archive accepte jusqu’à 100 Mio par fichier, 12 fichiers par fiche, 2 000 fichiers et 512 Mio de contenu au total. Un dépôt identique dans la même fiche ne crée qu’une copie. La consultation et le téléchargement restent disponibles en lecture seule. Déposer et retirer exigent une session administrateur et `ATELIER3D_COMMANDES=1`.

Si un compte a été remplacé, une imprimante retirée ou des fiches effacées d’Anycubic, leurs originaux peuvent encore occuper le quota. Pour libérer cet espace, téléchargez d’abord les originaux encore accessibles que vous souhaitez conserver dans la nouvelle archive. Arrêtez Iportail et déplacez **le seul répertoire `private/originaux` de l’Atelier 3D** vers un emplacement de sauvegarde privé hors du volume actif. Conservez les permissions du dossier (`0700`) et des fichiers (`0600`). Après redémarrage, la consultation affiche une archive vide qui dispose de tout le quota. Le prochain dépôt recrée le répertoire.

Cette rotation porte sur toute l’archive. La sauvegarde reste isolée du compte actif. Pour la restaurer, arrêtez Iportail, mettez l’éventuelle nouvelle archive de côté et remettez l’ancien dossier à son emplacement. Les fiches et le compte correspondant restent nécessaires pour consulter les originaux restaurés.

## Diagnostic

**Réglages → Ouvrir le diagnostic** est en lecture seule et ne s’adresse jamais à l’imprimante. Il signale une lecture Cloud trop ancienne, un flux MQTT muet ou déconnecté et un écart d’horloge de plus de deux minutes entre les rapports MQTT et le serveur. **Capturer la forme des rapports** enregistre pendant cinq minutes, en mémoire, les noms et les types des champs des rapports MQTT et des réponses Cloud de l’imprimante suivie, sans aucune valeur ni identifiant. Les clés qui ressemblent à un numéro de série sont masquées. La capture reste consultable trente minutes, puis disparaît au redémarrage. Elle sert à qualifier un nouveau micrologiciel sans exposer de données. Le lancement de la capture exige une session réelle, la même origine et le jeton CSRF ; sa lecture reste disponible quand `ATELIER3D_COMMANDES` vaut `0`.

## Notes du micrologiciel

**Réglages → Notes du micrologiciel** affiche les notes de la version disponible puis celles de la version installée de la Kobra S1 suivie. Les notes de la version disponible viennent d’abord du Cloud ; à défaut, d’une page publique du wiki Anycubic. Celles de la version installée viennent du wiki. La fonction est en lecture seule : elle n’installe rien, n’envoie aucun ordre et ne propose aucune mise à jour. Cette lecture s’inspire de l’ancienne application autonome du même auteur.

Le lecteur n’accède qu’à `wiki.anycubic.com`, liste figée dans le code, avec une adresse de page propre à chaque modèle. Chaque requête exige HTTPS sur le port 443 et un TLS vérifié, sans proxy d’environnement ni identifiant. Le DNS est résolu puis contrôlé : une adresse privée, de bouclage, de lien local ou réservée refuse la connexion, qui se fait sur l’adresse vérifiée. Les redirections sont suivies deux fois au plus et chaque cible est revalidée contre la même liste ; sinon elle est refusée. La page est limitée à 256 Kio, la requête à 6 secondes. Le journal des versions est conservé 6 heures (15 minutes après un échec, sans réessai plus fréquent) et le résultat par imprimante 5 minutes. Le HTML est réduit à des lignes de texte (60 lignes de 400 caractères au plus) puis rendu par des nœuds texte. Les erreurs ne renvoient qu’un état fixe, sans adresse ni détail. La route `GET /micrologiciel` exige une vraie session et refuse tout autre verbe et tout paramètre.

## Carnet d’entretien

Dans la rubrique **Entretien**, sélectionnez **Rappels** pour choisir un intervalle en jours, heures d’impression ou kilos de filament consommés. Notez une intervention pour démarrer le calcul. Vous pouvez consigner une intervention et sa note pendant une absence des compteurs Cloud, et saisir le compteur d’heures que vous connaissez. L’échéance reste inconnue tant qu’il manque une mesure ou que le compteur courant est inférieur à celui de l’intervention. Un rappel passe à **Bientôt** à partir de 80 % de l’intervalle. La date de pose et le jour d’une intervention utilisent le fuseau régional du portail.

Dans **Pièces**, indiquez le matériau et le diamètre de la buse, la surface du plateau et leurs dates de pose ou leur origine. Le carnet affiche les heures d’usage quand il connaît les deux positions du compteur. Indiquez explicitement le remplacement de la buse en notant l’intervention correspondante pour enregistrer son nouveau point de départ. Le suivi réduit l’intervalle de contrôle de la buse si un relevé récent signale un filament à fibres dans l’emplacement chargé.

La section **Guide** présente les points d’entretien de la Kobra S1. Les intervalles en heures et le rappel de coupe-filament en kilos sont des réglages modifiables du carnet. Consultez la documentation pour les procédures propres au modèle et les repères exprimés en bobines. [Recommandations d’entretien Anycubic Kobra S1](https://wiki.anycubic.com/en/fdm-3d-printer/kobra-s1-combo/maintenance-recommendations).

Iportail conserve jusqu’à 40 rappels par machine, avec les 50 dernières interventions de chaque rappel, dans le volume privé. La consultation et les écritures du carnet passent par la session administrateur. Les écritures sont locales, disponibles en lecture seule de l’imprimante et protégées par origine et CSRF.

## Parc d’imprimantes

Le bouton **Parc**, affiché dès que le compte compte au moins deux imprimantes, rassemble jusqu’à 32 Kobra S1 du catalogue Cloud. Chaque carte indique l’état de connexion, l’activité rapportée et l’heure du dernier relevé. Une erreur Cloud se distingue d’un état hors ligne. Les relevés âgés de plus de deux minutes sont signalés comme anciens. Une mise hors ligne observée sur au moins trois minutes ouvre un incident. Les huit dernières transitions sont consultables tant que le lecteur et le compte restent actifs.

Le mur réutilise la cadence de lecture existante du catalogue. Le détail HTTP et le flux MQTT restent liés à la machine suivie. **Ouvrir le suivi** depuis une carte utilise la sélection privée de l’Atelier.

## Épisodes de chauffe dans le Suivi

L’Atelier compare mesure et consigne d’un même rapport de la buse ou du plateau, séparément par tâche. Pendant le préchauffage, il signale un écart supérieur à 5 °C observé au moins cinq minutes pour la buse ou dix minutes pour le plateau. Pendant l’impression, une baisse supérieure à 10 °C doit durer une minute et suivre une stabilisation à la même consigne. Les seuils de retour sont de 3 °C et 5 °C. Un relevé hors plage de mesure avec une consigne valide est signalé à part.

Une mesure partielle, un silence de plus de 90 secondes ou une imprimante hors ligne interrompt le suivi. L’écart doit de nouveau être observé pour ouvrir un nouvel épisode. Une consigne modifiée ou coupée ferme l’épisode concerné. Le masquage s’applique dans la fenêtre courante. Ces observations restent consultatives et les commandes de l’Atelier sont indépendantes.

## Catalogue de filaments

L’inventaire conserve le stock déclaré et la dernière affectation de chaque bobine à un boîtier et une case. Les bobines et les seuils d’humidité sont propres au compte et à l’imprimante sélectionnés.

Dans **Suivi → ACE et filaments**, le catalogue s’ouvre à partir de la carte ACE ou de la fiche associée à un emplacement. La référence est rapprochée par égalité exacte et uniquement lorsque le relevé indique une identification RFID. Une référence absente, inconnue ou liée à plusieurs fiches ne déclenche aucun choix. Les réglages manuels, les bobines retirées et les anciennes mesures conservent leurs indications propres.

Le catalogue intégré fonctionne hors ligne. Les conseils de séchage disponibles renvoient à leur fiche fabricant. Une fiche locale peut comporter une référence fabricant, une photo et un conseil de séchage. Jusqu’à 24 fiches sont conservées dans le volume privé. Les photos choisies dans le navigateur sont réduites à 160 pixels sur leur côté le plus long et conservées en PNG. L’ajout, la modification et la suppression exigent une vraie session administrateur, une origine valide et un jeton CSRF. Les conseils de séchage sont consultatifs.

## Filament consommé par bobine

Le total « Filament utilisé » provient du détail Cloud de la Kobra. Le parcours d’historique paginé ne dispose pas d’une consommation qualifiée pour chaque bobine d’une tâche passée. Le Cloud peut fournir, dans le parcours des tâches, une longueur totale extrudée et des estimations en grammes pour les couleurs prévues par le trancheur. Ces couleurs et leurs index ne désignent pas les bobines physiques utilisées, notamment lorsque deux bobines ont la même couleur ou qu’un emplacement est rechargé entre deux tâches. Le pourcentage restant de l’ACE décrit la bobine présente lors du relevé.

Pour attribuer une consommation, il faudrait relever pour une même tâche l’association entre les filaments et les bobines pendant l’impression, ainsi que l’usage réel de chaque filament. Si le Cloud ne remonte qu’une longueur, toute conversion en grammes dépend aussi du diamètre et de la densité. La [documentation Cloud de Nino6689](https://github.com/Nino6689/anycubic-cloud-client/blob/7ad0e8a1016684a3875408b9dd928360288abe49/docs/PROTOCOL.md#3-jobs--projects) et [l’estimation faite par l’intégration 2.9.12](https://github.com/Nino6689/hass-anycubic/blob/v2.9.12/custom_components/anycubic_cloud/filament.py#L188) décrivent ces données et leurs limites.

## Piste locale Rinkhals

Le Cloud reste la source de l’application. La documentation de [Rinkhals](https://github.com/rinkhals-community/Rinkhals) indique le support de la Kobra S1, notamment pour les firmwares 2.7.0.9 et 2.7.2.7. Le contrôle de faisabilité en lecture seule utilise une adresse déjà connue, sur le port Moonraker configuré, avec `GET /server/info` puis `GET /printer/objects/list`. Ensuite, `GET /printer/objects/query?webhooks=state&print_stats=state&extruder=temperature&heater_bed=temperature` permet de qualifier le suivi Kobra. Interroger `mmu` seulement si l’objet existe. Son inventaire et ses champs ACE dépendent de la version et ne garantissent pas la température ou l’humidité de l’ACE 2 Pro. Voir la [documentation primaire Moonraker](https://moonraker.readthedocs.io/en/latest/external_api/printer/).

Rinkhals est présent d’après le propriétaire. La version installée, l’adresse Moonraker et l’exposition réelle des objets ACE restent à relever sur cette machine. Cette recette est distincte et n’appelle ni changement de firmware, ni commande machine.

## Démonstration et figures d’entretien

`tests/donnees-demo.mjs` fournit un jeu entièrement fictif : trois machines (en impression, au repos, en erreur), des bobines dont une presque vide, un historique, un carnet d’entretien et des tendances. Les recettes et les captures l’emploient ; le serveur réel ne le produit jamais. Tout état marqué `demonstration: true` affiche en permanence la pastille **Démonstration** dans la barre et le message « Démonstration : données fictives. » en pied de fenêtre. `tests/demonstration-rendu.test.js` parcourt ces machines au téléphone, en tablette et sur bureau, en clair et en sombre, avec contrôle du clavier et de l’absence de débordement (`ATELIER3D_CAPTURES` désigne un dossier hors du dépôt pour les captures).

Le guide du carnet (**Réglages → Entretien → Guide**) illustre chaque étape par un schéma SVG original, dessiné pour Iportail (`portail/figures-entretien-formes.js`), sans image ni logo de tiers. Chaque schéma porte un titre accessible et suit la couleur du texte, en clair comme en sombre.

## Vérification locale

```sh
npm test
PYTHONPATH=modules/atelier3d/serveur python3 -B -m unittest discover -s modules/atelier3d/tests -p 'test_*.py'
node outils/recette/diagnostic-atelier3d.mjs --tous
PLAYWRIGHT_MODULE=/chemin/vers/playwright/index.mjs node modules/atelier3d/tests/reglages-rendu.mjs
```

Les tests automatisés et le diagnostic CLI emploient des données fictives. La recette Cloud réelle exige le Slicer fermé et des mesures attribuées séparément à la Kobra et à l’ACE, avant et après une relecture Cloud.
