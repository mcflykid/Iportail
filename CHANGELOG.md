# Notes de version

## 0.2.43

### Les nouveautés en bref

- **Accueil.** L’ordinateur et l’iPad partagent la même grille, même quand on tourne la tablette. (#902)
- **Apps.** Vous pouvez marquer plusieurs articles comme lus en une fois, programmer une alarme et retrouver un morceau dans la liste des titres. Un Assistant facultatif peut résumer un article avec votre accord. (#916, #929, #704, #886)
- **Mise à jour.** Au premier démarrage, le portail range automatiquement les données des anciennes installations par app. Prévoyez de la place pour deux copies et faites une sauvegarde sur un autre disque avant la mise à jour. (#911)

### Accueil

- **Grille.** L’accueil utilise 14 colonnes et 7 rangées sur ordinateur et sur iPad, en portrait comme en paysage. Lors de la mise à jour, les éléments d’une ancienne page qui ne trouvent plus de place passent sur une page à la suite. (#902)
- **Centre de contrôle.** Les tuiles se remplissent à mesure que leurs données arrivent. Vous pouvez laisser le Centre ouvert pendant le chargement. (#937)

### Réglages

- **Fiches des apps.** Une maquette interactive permet d’essayer la recherche d’une app ou d’un raccourci et de voir comment ses réglages et ses autorisations sont présentés. Elle s’ouvre depuis la documentation. (#903, #931) [Ouvrir la maquette](docs/maquette-reglages.html)
- **Catalogue.** Installer, activer, désactiver ou retirer une app exige une session d’administration ouverte. Le portail vérifie aussi que la demande vient de sa propre page d’administration. (#904)

### Apps

- **Actualités.** Cochez plusieurs articles, puis marquez toute la sélection comme lue ou non lue en une seule fois. (#916)
- **Assistant.** Avec votre clé DeepSeek, cette app privée peut résumer un article ou expliquer une mesure du serveur ou de consommation électrique. Vous voyez le texte après masquage des informations personnelles et vous confirmez son envoi. (#886)
- **Atelier 3D.** La vue Appareil rassemble les températures, la ventilation, l’éclairage et la vitesse. Sur une imprimante compatible, les mouvements des axes demandent une confirmation. Le séchage du filament se démarre ou s’arrête en un clic si le boîtier le permet. Le direct propose un zoom et une capture d’image. L’historique permet de filtrer les impressions par date et de les noter. (#895, #915, #923)
- **Horloge.** Programmez une alarme ponctuelle ou choisissez les jours où elle doit sonner. Ouvrez l’onglet des alarmes pour autoriser le son et gardez la page ouverte. En arrière-plan, la sonnerie peut être retardée. (#929)
- **Maison.** Dans Électricité, la vue « Jour » détaille la consommation heure par heure et le coût si le tarif est renseigné. Le widget distingue les heures creuses et les heures pleines quand elles sont connues. En grand format, il compare les heures mesurées avec la veille. Les jumelages Apple Maison suivent aussi le nouveau rangement du portail. (#881, #917, #939)
- **Météo.** La fiche met la vigilance en avant et présente les prévisions par heure et par jour. Des cartes détaillent notamment le vent, la température ressentie et l’indice UV quand ces mesures sont disponibles. (#930)
- **Musique.** La vue Titres permet de chercher un morceau et de trier par nom, artiste ou date d’ajout. La lecture aléatoire pioche dans toute la bibliothèque et le lecteur peut répéter un titre ou toute la liste. Le widget ouvre les derniers albums ajoutés. Les artistes sans morceau ni album à écouter quittent la liste. Une écoute privée s’arrête au verrouillage ou à la déconnexion. (#704, #887, #922)
- **Freebox et consoles.** Le plan du réseau affiche le nom du commutateur suivi. La Freebox détecte la version de son interface de connexion. Xbox espace ses vérifications quand le service le demande et PlayStation indique quand renouveler un accès expiré ou révoqué. (#921, #933)
- **Imprimante HP et Synology.** Le portail reconnaît mieux une imprimante au repos. Les courbes du serveur de stockage affichent l’historique disponible dès l’ouverture, puis se complètent avec les nouvelles mesures. (#918, #919, #925)

### Sécurité et fiabilité

- **Apps indépendantes.** Si une app échoue au démarrage, les autres restent disponibles. Les apps qui enregistrent leurs fichiers par le portail ont une limite de place. Le lecteur PlayStation se met en veille après cinq minutes sans demande et redémarre à la prochaine consultation. (#883, #906)
- **Données après la mise à jour.** Le portail vérifie les fichiers copiés et conserve une copie locale de l’ancien rangement. Si le portail reprend avec l’ancien rangement, la raison figure dans Réglages → Général → Informations. Le guide explique comment revenir à la copie d’avant la mise à jour. (#911) [Guide de migration](docs/migration-volume.md)
- **Publication.** La préparation d’une version attend que son brouillon soit visible sur GitHub avant de le vérifier. Un bref délai d’affichage pouvait interrompre la publication. (#936)

## 0.2.42

### Les nouveautés en bref

- **Accueil.** Le portail occupe tout l’écran sur iPad lorsqu’il est installé comme app web. Le Centre de contrôle se personnalise et la galerie de widgets est plus claire.
- **Apps.** Musique lit votre bibliothèque Plex. Actualités peut récupérer les articles complets et Fichiers recherche aussi dans les sous-dossiers.
- **Suivi.** L’Atelier 3D met l’impression en cours au premier plan. Serveur signale les incidents, les mises à jour d’images Docker et, sur option, l’état de santé des disques.
- **Administration.** Réglages permet de fermer les sessions ouvertes sur d’autres appareils. L’installation Docker de base réunit le portail et son lecteur Docker dans un seul conteneur.

### Accueil

- **Plein écran.** Sur iPad, l’app web laisse la place à la barre système, remplace son propre bouton de date et d’heure par une cloche et utilise la hauteur disponible jusqu’en bas de l’écran. La première rangée reste à distance des commandes du haut, y compris lorsque le portail est réduit. (#893, #898)
- **Personnalisation.** Un appui long sur le fond ouvre la modification de la page. Un clic droit ouvre un menu. Les tailles de widgets portent les mêmes noms partout et un dessin permet de les comparer. La Bibliothèque classe les apps selon leur catégorie et la navigation rend mieux la main au clavier après la fermeture d’une app. (#708, #712, #864, #876)
- **Galerie.** Les aperçus reprennent le dernier relevé disponible. En cas de problème, ils distinguent une source à configurer, une source réservée à l’espace privé et une source en panne. Les doublons sont retirés, le cadenas des widgets privés s’explique au toucher et Actualités montre des articles fictifs dans son aperçu lorsqu’aucune chaîne n’est suivie. (#685, #750, #876, #932)
- **Recherche.** Ouvrez la recherche avec `⌘K` ou `Ctrl+K`. Elle annonce le nombre de résultats et retrouve les articles d’Actualités ainsi que les services suivis dans l’espace privé. (#743, #778, #797)
- **Centre de contrôle.** Ajoutez, déplacez, redimensionnez ou retirez des commandes, au toucher ou au clavier. La disposition est gardée dans ce navigateur. Les états des commandes sont plus lisibles et la pastille Plex de l’accueil laisse place au widget de lecture existant. (#864, #871, #897)

### Réglages

- **Général.** Informations indique la version et le canal de l’image, ainsi que la place utilisée et disponible. Les mentions légales et les crédits ont chacun leur page. Le contrôle de sécurité affiche un état de chargement, et le curseur de taille du texte laisse sa valeur visible sur téléphone. (#701, #722, #838, #864, #928)
- **Apps.** Le catalogue permet de chercher une app, de consulter ses prérequis, de l’activer et de choisir si elle apparaît sur la page en cours ou dans le Dock. Les apps intégrées et les paquets à installer ont leurs propres fiches. (#712, #864)
- **Conteneurs.** Un conteneur en marche qui n’a pas encore de widget peut être proposé dans Réglages > Conteneurs. Vous pouvez l’ajouter ou l’ignorer. Les refus sont mémorisés et suivent l’export du coffre. Une rubrique séparée, « Appareils et services », rassemble le matériel et les services qui ne tournent pas dans un conteneur. (#732, #789, #834, #864)
- **Accès aux services.** Les fiches expliquent où trouver l’adresse du service, comment l’autoriser et pourquoi une clé doit être saisie à nouveau après un changement d’adresse. (#870)

### Apps

- **Actualités.** Choisissez entre les cartes et une liste compacte sans images. Ouvrir un article le marque comme lu, avec la possibilité de le remettre en non lu. L’app peut aller chercher le texte complet sur le site, chaîne par chaîne, et revient au résumé quand le texte complet est indisponible. Elle retrouve davantage d’images, accepte d’anciens formats de flux et indique si une chaîne a disparu. La limite passe à 300 articles par chaîne, favoris en plus. (#744, #748, #754, #770, #872, #882)
- **AirVPN.** La rubrique Appareils distingue une liste vide, un accès à configurer et une erreur de lecture. Les courbes de l’app gardent jusqu’à une heure de relevés lorsque le compte est configuré. (#864, #920)
- **Apple TV.** La télécommande se retrouve dans le Centre de contrôle et le jumelage dans la fiche de l’app. Le widget moyen utilise mieux sa hauteur. (#864, #897)
- **Atelier 3D.** « Maintenant » met l’aperçu ou la caméra, l’avancement et les commandes de l’impression au premier plan. La chauffe et le filament ont leurs propres cartes. Le filament chargé s’affiche lorsque son emplacement est confirmé. Les courbes et statistiques rejoignent Historique > Mesures, les noms d’impressions sont plus lisibles et la file d’attente manuelle est retirée. Les lancements directs depuis les fichiers et les réimpressions restent accessibles sur le matériel compatible. (#807, #863, #879, #884, #914)
- **Atelier 3D, commandes.** L’envoi d’un G-code s’ouvre dans une fenêtre dédiée et continue si vous la fermez. La préparation peut avertir d’un manque de filament quand les données le permettent. Avec les commandes activées, les réglages réversibles s’appliquent directement, les mouvements et la chauffe demandent une confirmation, et l’arrêt ou la suppression passent par un bouton rouge explicite. Le lancement et la dissociation gardent leur confirmation écrite. (#438, #758, #775, #895)
- **Atelier 3D, caméra et entretien.** Le direct propose de réessayer après une coupure et distingue plusieurs causes d’absence d’image. Le diagnostic aide à savoir si les relevés de l’imprimante arrivent. Réglages donne accès aux notes du micrologiciel en lecture seule et le guide d’entretien ajoute des schémas. (#186, #692, #775, #780, #786, #788, #875, #892)
- **Calendrier.** L’agenda du mois en cours commence aujourd’hui, les calendriers décochés le restent à la réouverture et la recherche tient dans la barre sur petit écran. Le widget Sorties reste disponible jusqu’au format Grand. (#864, #885)
- **Fichiers.** À l’envoi, choisissez de remplacer un fichier du même nom, de garder les deux ou d’annuler. La recherche peut inclure les sous-dossiers et les étiquettes de couleur servent de filtre. Les volets s’adaptent à la largeur, « Récents » affiche les fichiers récents et « Terminé » permet de quitter l’aperçu ou l’éditeur sans clavier. Les liens expirent par défaut au bout de sept jours. Le Journal note leur ouverture avec un repère qui permet de retrouver le lien dans Fichiers sans le révéler. (#712, #734, #795, #799, #800, #805, #864, #932)
- **Freebox.** L’Aperçu reprend le modèle et les mesures de la box. Les états des baux réseau, redirections et appels sont plus clairs. L’autorisation se lance depuis l’Aperçu et affiche le résultat. La carte Réseau nomme le commutateur détecté ou configuré et affiche ses ports lorsque les mesures sont disponibles. Le widget distingue les appareils en ligne, en Wi-Fi et en Ethernet. (#755, #774, #864, #921, #925)
- **Horloge.** Retrouvez les cadrans des villes, le chronomètre et le minuteur. Les durées suivent le temps réellement écoulé et l’heure reste lisible sous forme de texte. (#781, #864)
- **Imprimante HP.** L’app conserve un relevé d’encre par jour pendant 90 jours au maximum. Elle distingue une imprimante joignable, une impression en cours, un manque de papier et un bourrage, selon ce que l’imprimante communique. (#864, #919)
- **Maison.** L’accueil met en avant les pièces et signale les lumières injoignables. Les réglages permettent d’associer un pont Hue et indiquent si la demande a abouti. La grille de caméras s’ajuste sur tablette avec des noms plus lisibles. La caméra de l’imprimante s’ouvre dans le lecteur commun. Sur option, les caméras compatibles utilisant un flux RTSP peuvent aussi être ajoutées à Apple Maison. (#749, #755, #756, #842, #864, #875, #933)
- **Maison, électricité.** Les relevés Linky indiquent les jours de la semaine et précisent pourquoi une courbe manque. Le widget « Heure par heure » présente le dernier jour relevé, distingue les heures creuses si le contrat les fournit et compare avec la veille en grand format lorsque les données sont disponibles. (#740, #842, #898)
- **Météo.** Les prévisions heure par heure se parcourent au clavier et situent le lever et le coucher du soleil. Un retard passager de la source de vigilance ne suffit plus à écarter un bulletin encore valable. (#712, #740, #864)
- **Musique.** Parcourez les artistes, les albums et les titres de Plex. Le lecteur propose la recherche, le tri, la lecture aléatoire et la répétition. Les fiches d’artistes distinguent leurs albums des disques sur lesquels ils apparaissent. Le widget montre les derniers albums ajoutés ou les commandes de lecture. **Si Musique est active et Plex configuré en mode conteneur unique, tout visiteur peut écouter les bibliothèques musicales et en enregistrer les morceaux sans compte.** Une installation qui sépare le rôle public conserve une vitrine pour cette app. (#704, #746, #864, #887, #922)
- **Notifications.** Les événements sont groupés par app et par jour, en une colonne. La recherche et les filtres aident à retrouver un événement. Un effacement ordinaire peut être annulé pendant cinq secondes et les notifications de sécurité sont conservées. (#848, #864)
- **PlayStation.** Retrouvez le profil, les jeux récents, la collection et les trophées dans des vues séparées, avec une fiche par jeu. Les jeux à trophées restent consultables lorsque l’accès à l’historique des parties est refusé. Un titre reste visible quand la jaquette manque. (#844, #877, #896)
- **Serveur.** Les mesures de la machine restent séparées de celles du NAS et de la box. L’app explique comment configurer les mesures de stockage et peut lire l’état des disques, dont l’usure et les erreurs signalées, avec l’option SMART. Les fiches de service montrent les incidents récents et permettent de suspendre les alertes d’un service pendant sa maintenance. Les mises à jour d’images Docker sont signalées, avec une raison quand le résultat est inconnu. Leur installation reste manuelle. (#733, #741, #753, #794, #851 à #858, #864, #870, #925)
- **Synology.** L’app précise l’état des baies, des volumes et de l’ensemble de disques. Les courbes reprennent les relevés disponibles dès l’ouverture. La lecture des baies tient compte du nom de certificat configuré avec `SYNOLOGY_NOM_TLS`. (#730, #736, #864, #918, #925)
- **Xbox.** Retrouvez les jeux et les succès dans des vues séparées. La fiche du jeu affiche la progression et les succès lorsqu’ils sont fournis, et les images de succès gardent leur format large. (#844, #877, #894)

### Sécurité

- **Sessions actives.** Réglages > Compte et sécurité > Session montre les appareils et les navigateurs connectés. Fermez une session distante ou toutes les autres en gardant la vôtre. Une session verrouillée reste visible et peut être fermée depuis un autre appareil. (#594, #600, #718, #898)
- **Mot de passe.** Après une saisie réussie, les confirmations ordinaires de la même session en profitent pendant quinze minutes. Les opérations du coffre, l’affichage du code d’ajout à Apple Maison et le changement de mot de passe demandent toujours une saisie. Le renouvellement des codes de secours exige le mot de passe et un code de l’application de double authentification. (#864, #869, #898)
- **Données des visiteurs.** Les widgets médias placés sur une page publique peuvent afficher leurs données et affiches sans dévoiler les accès du coffre. La vue publique des disques se limite aux numéros et aux états des baies. La température du processeur reste privée. Les relevés privés gardés dans l’onglet sont oubliés lorsque la session se verrouille ou se termine. (#679, #712, #864)
- **Autorisations.** L’autorisation Freebox, l’association Hue et la liaison Xbox exigent une vraie connexion au portail et une demande issue de la bonne adresse du portail. L’ajout d’une caméra à Apple Maison ouvre une fenêtre de dix minutes après vérification du mot de passe. (#755, #756, #774)

### Installation et mise à jour

- **Premier démarrage.** L’assistant indique les trois étapes de création du compte. Sur un volume neuf, le code temporaire se lit avec `docker compose logs portail`. Le fichier protégé reste une solution de repli. La saisie accepte les minuscules, les espaces et l’absence de tiret. (#646, #731, #898)
- **Distribution.** Le canal stable utilise les étiquettes `0.2.42` et `latest`. Le canal de développement a ses propres étiquettes. Réglages affiche le canal et la version de l’image en cours. Iportail est publié sous licence GNU AGPL 3.0. (#711, #714, #722)

### Mise à jour depuis la 0.2.41

- **Sauvegarde et Compose.** Avant le premier démarrage, arrêtez le portail sans supprimer son volume. Faites une sauvegarde chiffrée du volume et conservez l’ancienne image, la clé du coffre et la configuration en lieu sûr. Dans le même dossier et avec le même projet Compose, remplacez `compose.yaml` et les fichiers d’options utilisés par ceux de la version. Gardez vos valeurs dans `.env` et `iportail.env`, reprenez la ligne `COMPOSE_FILE` du nouveau modèle, puis lancez `docker compose config --quiet` et `docker compose up -d`. Le guide utilise Docker Compose 2.24.4 ou plus récent. (#745, #759, #765) [Guide d’installation](docs/installation.md)
- **Lecture de Docker.** Le lecteur de Docker tourne désormais sous un compte séparé à l’intérieur du conteneur. Seul ce lecteur ouvre l’accès au moteur et il transmet au portail quelques lectures filtrées. Le Compose fourni prépare le démarrage et le dossier temporaire du lecteur. `DOCKER_SOCKET_GID` n’est plus utilisé. Si l’ancien service `proxy-docker` appartenait uniquement à ce projet, `docker compose up -d --remove-orphans` permet de le retirer après remplacement des fichiers. Pour conserver un proxy de socket existant, renseignez `IPORTAIL_DOCKER_AMONT` et `IPORTAIL_DOCKER_RESEAU` avec l’option fournie. (#759, #764, #866, #868)
- **Options.** `IPORTAIL_DOMAINE`, `IPORTAIL_RESEAU_MEDIA` et `IPORTAIL_DOSSIER_FICHIERS` gardent leur nom. `IPORTAIL_MESURES_HOTE=1` remplace l’ancien bloc commenté des mesures de la machine. `IPORTAIL_SMART=1` active la configuration de la santé des disques sous Linux, avec les disques à désigner dans son fichier d’option. `IPORTAIL_HOMEKIT_ADRESSE` sélectionne l’option Apple Maison, avec ses réglages de réseau et de ports dans le modèle. Le fichier `iportail.env` accepte aussi `QBITTORRENT_COOKIE_NAME` si un proxy renvoie plusieurs cookies. (#753, #759, #760, #933) [Variables d’environnement](docs/variables-environnement.md)
- **Node et journaux.** Node.js 24 LTS remplace Node.js 22. L’image l’inclut. Mettez votre interpréteur à jour si vous lancez Iportail hors Docker. Un lecteur Atelier 3D installé à part exige Python 3.11 ou plus récent. Le journal du conteneur passe au texte en couleur par défaut. Utilisez `IPORTAIL_LOG_FORMAT=json` si un outil lit ces journaux, `IPORTAIL_LOG_COULEUR=0` pour retirer la couleur ou `IPORTAIL_PROFIL_MEMOIRE=0` pour couper l’échantillonnage mémoire. (#710, #721, #737, #783)
- **Données existantes.** Le rangement versionné du volume reste facultatif. Actualités met sa base à jour à l’ouverture et ramène chaque chaîne à 300 articles hors favoris. Les sessions valides d’avant la mise à jour sont relues. La disposition s’adapte aux tailles de widgets retirées et certains anciens widgets de services retirés disparaissent. L’Atelier relit les anciennes entrées de lancement dans son journal même après le retrait de la file. (#744, #712, #718, #864, #898, #914)
- **Rangement des apps.** Les apps intégrées regroupent leurs écrans et leurs widgets dans leurs dossiers. Vous n’avez aucun répertoire d’app à déplacer dans le volume. Une installation existante garde ses choix d’activation, sauf pour les apps désormais indispensables dans le catalogue. Sur un volume neuf, Météo, Horloge, Serveur, Notifications et l’App Store sont actifs au départ. Les autres apps se choisissent dans le catalogue. (#864, #883, #884, #901, #932)
- **Retour à la 0.2.41.** Arrêtez la 0.2.42, restaurez la sauvegarde chiffrée d’avant la mise à jour sur un volume séparé, puis redémarrez avec l’image et la configuration exactes de la 0.2.41. Vérifiez la connexion, le coffre et vos réglages. Gardez le volume de la 0.2.42 à part pour conserver les données écrites depuis la mise à jour. [Procédure de retour](docs/canaux-docker.md#mettre-à-jour-et-revenir-à-une-version-précédente)

### Fiabilité

- **Relevés.** Les widgets réaffichent plus vite le dernier relevé utile, espacent les demandes quand une source échoue et évitent les lectures en rafale. Les courbes de Freebox, Serveur et Synology réutilisent les mesures datées disponibles et évitent les doublons. (#493, #685, #827, #883, #918, #925)
- **Connexion et arrêt.** Un refus passager de lecture ne ferme plus la session si le serveur confirme qu’elle est encore valable. Une fuite de mémoire qui pouvait arrêter le portail a été corrigée. À l’arrêt du conteneur, le portail et son lecteur Docker reçoivent une demande d’arrêt propre. (#710, #826, #836, #913)
- **Diagnostic.** Les journaux du conteneur datent leurs lignes en UTC, masquent les secrets et les informations d’identification, et limitent leur taille. La supervision distingue mieux un service injoignable d’une destination refusée et peut contrôler un service qui ne répond pas à la demande courte habituelle. Les essais automatiques couvrent davantage de parcours au clavier, au toucher, dans Chromium et dans WebKit. (#647, #737, #791, #867, #888, #901, #924, #932, #933)

### À vérifier par le propriétaire

- **Après la mise à jour.** Ouvrez Réglages > Général > Informations, vérifiez la version et retrouvez une disposition, une app et un accès déjà configurés. Si vous utilisez Docker, vérifiez que Réglages > Conteneurs affiche l’inventaire.
- **Compte et accès public.** Reconnectez-vous dans une fenêtre privée avec le mot de passe et le second facteur. Vérifiez les sessions actives. Si Musique est activée avec Plex, contrôlez depuis une fenêtre sans connexion les bibliothèques accessibles aux visiteurs.
- **Accueil sur iPad.** Ouvrez Iportail depuis l’écran d’accueil de l’iPad. Vérifiez l’espace autour de la barre système, le bas de l’écran et les commandes du Centre de contrôle en portrait et en paysage.
- **Matériel.** Sur les intégrations que vous utilisez, vérifiez les ports du commutateur, les relevés des disques, les jours du dernier relevé Linky et le direct de la caméra de l’imprimante. Pendant une impression déjà en cours, vérifiez l’aperçu et l’indication du filament chargé.
- **Fichiers et Actualités.** Retrouvez un fichier dans « Récents » et ouvrez un article favori conservé après la mise à jour.

## 0.2.40

- Plex, Kavita, Lecture, Sorties, Activité Plex et Disques relisent les accès restaurés depuis le coffre.
- Le formulaire du Coffre utilise la largeur en paysage et affiche le nom de l’archive ainsi que le résultat de la restauration. Le premier mot de passe administrateur est confirmé avant le second facteur.
- L’inventaire indique si Docker est raccordé ou indisponible. Les journaux du conteneur précisent les causes de collecte et les étapes de restauration.

## 0.2.39

- Les exemples réseau emploient des données fictives. Les fonds livrés et trois pictogrammes de service utilisent des visuels génériques.

## 0.2.38

- **Reprise du coffre.** Sur une installation neuve, l’aperçu présente les origines de service à approuver avant la restauration. Le compte et la double authentification de la cible sont conservés. Une préparation hors ligne peut compléter un ancien export avec les accès d’intégration de son fichier d’environnement. (#634)
- **Notifications.** Les événements de l’Atelier 3D rejoignent l’historique des notifications. (#643)

## 0.2.37

- **Installation.** Le Compose de distribution démarre l’image de la release sans construire le dépôt. L’assistant prépare le compte et le second facteur avant l’import du coffre.
- **Coffre.** Les accès qBittorrent par clé API et les salons Discord gérés déjà fournis par le serveur peuvent être repris dans le coffre puis exportés. Les origines de service restent contrôlées à l’import.

## 0.2.36

- **Compte et sécurité.** Le journal des connexions conserve sept jours d’activité et permet de détecter une altération. La feuille « Depuis votre dernière visite » présente les événements récents sur chaque appareil. Les échecs répétés déclenchent un verrouillage progressif. Les alertes de sécurité signalent notamment un nouvel appareil. (#532, #554, #561)
- **Coffre.** L’archive peut désormais emporter la disposition de l’accueil, les définitions de connecteurs, les réglages des fiches de filament et le texte des mentions légales. Les photos des fiches se retrouvent avec la sauvegarde du volume. (#499)
- **Retour à la 0.2.35.** Restaurez la sauvegarde du volume d’avant mise à jour sur un volume séparé, avec le coffre et le journal des connexions. Redémarrez ensuite l’ancienne image avec ce volume restauré. (#499, #532)
- **Centre de contrôle.** Les tuiles Maison et les gestes d’ouverture sont disponibles. Depuis l’écran verrouillé, le Centre se limite aux commandes permises dans cet état. (#539, #581, #585, #598)
- **Notifications.** L’historique dispose de sa propre app. Les notifications peuvent être marquées comme lues par groupe et l’accueil présente un aperçu des trois dernières non lues. L’accès à l’app respecte le verrouillage de la session. (#556, #586, #597, #601)
- **Atelier 3D.** La caméra est accessible depuis le résumé. Les commandes de chauffe, ventilation, éclairage et vitesse sont disponibles sur le matériel compatible. Les réglages permettent de renommer ou dissocier une imprimante, et l’activité de l’Atelier peut être signalée dans Notifications. (#545, #578, #580, #582, #587, #589, #591, #603)
- **Accueil et Réglages.** La fraîcheur des relevés reste consultable dans le détail sans ajouter de pastille sur l’accueil. Les widgets respectent le délai de reprise indiqué par leur source. Réglages rassemble les options générales, et le nom du compte reste lisible quand le texte est agrandi. (#544, #552, #572, #596, #608)
- **Widgets réseau.** Gluetun affiche la région entière en 4 × 4. Cloudflare affiche son état en français dans la petite carte 2 × 2, où les débits de réception et d’envoi sont masqués. (#573, #576)
- **Préchauffage des widgets.** Un pilote facultatif prépare certaines sources de l’accueil après le démarrage. Il est désactivé par défaut. Les installations qui souhaitent l’essayer peuvent activer `PRECHAUFFAGE_WIDGETS=1`. (#602)

### À vérifier par le propriétaire

- En fenêtre privée, vérifiez que le mot de passe puis le second facteur permettent de vous reconnecter. Si une activité notable récente a été enregistrée depuis un autre appareil, vérifiez que la feuille « Depuis votre dernière visite » la présente.
- Vérifiez que la disposition de l’accueil, les connecteurs et les fiches de filament sont toujours présents.
- Consultez le Centre de contrôle, Notifications et le résumé de l’Atelier 3D.

## 0.2.35

- **Widgets Plex.** Activité, Classement annuel et Ajouts récents s’affichent tout de suite avec le dernier relevé connu, puis se mettent à jour d’eux-mêmes. (#541)
- **Relevés à jour ou périmés.** Un widget dont le relevé est ancien ou dont la dernière collecte a échoué le signale. L’infobulle commence alors par « Périmé ». (#511, #525)
- **Widgets plus lisibles.** Les volumes Synology, le disque Freebox et les encres HP ont des barres de capacité, qui changent de couleur et de forme quand il faut surveiller. Les conteneurs, les services et le RAID affichent leur état par une forme et un mot (✓ ! ×). En temps normal, un seul résumé s’affiche. (#512, #522)
- **Maison · Caméras.** Les tuiles remplissent l’écran dans un ordre stable. L’aperçu flouté de la chambre reste visible. La tuile de l’imprimante affiche son état. Le direct est cadré, avec une barre de contrôles. (#536)
- **Centre de contrôle.** Nouvelle grille de tuiles inspirée de l’iPad : Réseau (AirVPN, Freebox, Wi-Fi, Internet, en lecture seule), Thème clair ou sombre, Ne pas déranger et Réglages. (#530)
- **Réglages.** « Compte et sécurité » porte ce nom partout. La rubrique tient sur un écran : le mot de passe a sa propre page, et « Se déconnecter » se trouve dans le groupe Session. Sur un grand écran, les panneaux se rangent en colonnes. (#509, #517, #535)
- **Notifications.** L’historique garde 7 jours, y compris les notifications coupées dans Réglages, qui restent invisibles. Les alertes de sécurité (connexions, refus, blocages) ne peuvent pas être effacées à la main. Elles partent seulement après 7 jours. (#526)
- **Atelier 3D.** L’app reçoit la barre commune et des rubriques en contrôle segmenté. L’historique et les fichiers tiennent chacun sur un écran. Le carnet suit le jour du portail. Le résumé reste juste quand l’impression se termine le lendemain. (#495, #507, #518, #521, #533)
- **Dépôt.** Les captures de travail de la refonte de l’Atelier sont retirées du dépôt. (#515)
- **Tests.** Le lanceur des recettes navigateur ne force plus Chromium à n’utiliser qu’un seul processus, et chaque recette sort avec un code juste. (#542)

### Défaut connu

- Dans Réglages, le nom du compte est coupé quand le texte est agrandi à 140 % (#537). La recette navigateur Réglages 110 le signale volontairement par un code d’erreur. Elle ne fait pas partie de la suite de tests et ne bloque pas cette version.

### À vérifier par le propriétaire

- Sur l’accueil, les widgets Plex (Activité, Classement annuel, Ajouts récents) doivent s’afficher aussitôt, sans attente.
- Dans Maison > Caméras, vérifiez les tuiles, l’ouverture du direct cadré et le fond noir de la tuile de l’imprimante.
- Ouvrez le Centre de contrôle depuis la barre d’état et essayez Thème et Ne pas déranger.
- Dans Réglages > Compte et sécurité, vérifiez que tout tient sur un écran. Ouvrez la page Mot de passe sans rien changer. Le bouton « Se déconnecter » se trouve dans le groupe Session.
- Dans l’Atelier, ouvrez le Résumé, l’Historique et les Fichiers. Une simple consultation suffit.
- Regardez les widgets Synology, Freebox, imprimante, conteneurs et services : barres, formes et mots d’état.
- Ouvrez le centre de notifications : les notifications des 7 derniers jours doivent y être.

## 0.2.34

- **Widgets plus rapides.** Chaque widget affiche tout de suite son dernier relevé connu, puis se met à jour en arrière-plan. Un service lent ne retarde plus les autres. Le diagnostic signale une source en panne au lieu de la croire à jour. Les mises à jour en arrière-plan s’arrêtent proprement quand le portail s’arrête. (#456, #496, #502)
- **AirVPN.** Nouvelle app privée : état du tunnel, sessions actives, abonnement et charge des serveurs. La clé d’API se saisit uniquement dans le coffre et n’est jamais réaffichée. Sans clé, l’app indique simplement qu’elle n’est pas configurée. L’appareil suivi est facultatif : sans lui, l’app suit la session de la sortie du tunnel. (#465, #470, #477, #480, #505)
- **Journal.** Les fenêtres sont centrées. Surveillance indique depuis quand la session en cours est ouverte. Une connexion faite après le rangement des données est bien comptée. (#485, #486)
- **Freebox.** Compteurs et débits par prise, baux DHCP et réservations, redirections, DMZ et UPnP en lecture seule. L’occupation des canaux Wi-Fi est suivie en mémoire. (#445, #454, #455, #482)
- **Accueil, Dock et App Store.** L’App Store reste dans le Dock privé et se manipule au toucher et au clavier. Les fiches des apps sont plus compactes. Les fonds Classique et Horizon sont remplacés par Ardoise. L’aperçu visiteur est retiré de la personnalisation. (#446, #473, #476, #478)
- **Réglages.** La carte Administrateur ouvre « Compte et sécurité » (ancien « Code et sécurité »). Activité a sa propre entrée, et les rubriques sont rangées en quatre groupes. « Se déconnecter » se trouve dans Compte et sécurité. (#498)
- **Apparence commune.** Toutes les apps partagent la même barre. Chaque widget montre la petite icône colorée de son app devant son titre. Un socle commun de graphiques prépare les visualisations. Les widgets de supervision et de débits Freebox affichent d’abord la valeur actuelle en grand, puis une petite courbe. (#431, #488, #491, #503)
- **Supervision et énergie.** Le processeur de chaque conteneur est conservé sur 24 heures. Linky fournit les courbes des 7 derniers jours. (#489, #490)
- **Synology.** Le Stockage résume la capacité. Une fiche détaille chaque baie et les 32 baies restent visibles. (#471, #472)
- **Atelier 3D.** Nouveau carnet d’entretien. Le résumé tient sur un écran, comme un tableau de bord. Il montre les bobines en tuiles et un aperçu de la file d’attente, en lecture seule. (#483, #487, #492)
- **Installation, Services et sauvegarde.** Un diagnostic est proposé avant la connexion. La fiche d’état d’un service guide le dépannage. Un exercice permet de répéter une restauration hors production. (#464, #468, #469)
- **Sécurité du dépôt.** Le contrôle de publication vérifie aussi les données de test et ne relève plus aucun constat. (#505)

### À vérifier par le propriétaire

- Ouvrez Réglages > Apps : l’app AirVPN doit être présente. Ouvrez-la : elle doit indiquer qu’aucune clé n’est configurée.
- Saisissez ensuite votre clé d’API AirVPN dans Réglages > Compte et sécurité > AirVPN. Elle est rangée dans le coffre et ne sera plus jamais réaffichée. Rouvrez l’app pour voir le tunnel, vos sessions et votre abonnement.
- Ouvrez l’accueil et quelques apps : les widgets doivent s’afficher aussitôt, puis se mettre à jour d’eux-mêmes.
- Dans le Journal, Surveillance doit indiquer la date d’ouverture de votre session en cours. Aucune nouvelle connexion n’est nécessaire.
- Parcourez la nouvelle barre latérale des Réglages et la carte Administrateur.
- Consultez Freebox (prises, DHCP, redirections), le Stockage Synology, les bobines et le carnet d’entretien de l’Atelier. Une simple consultation suffit.

## 0.2.33

- **Accueil et apps.** Météo, Horloge, Calendrier, Fichiers, Maison et Actualités adoptent des couleurs propres tout en gardant les mêmes repères. Météo affiche plus d’heures sans couper les prévisions. Horloge agrandit le cadran et place les villes à côté. Calendrier rend la date et la sélection plus lisibles.
- **Fichiers.** Un message indique clairement quand aucun dossier partagé n’est disponible. (#427)
- **Freebox.** Les mesures correspondent aux prises Ethernet du modèle. La fiche donne accès à Freebox OS et présente le Wi-Fi et les stations connectées plus en détail. (#436, #437, #443)
- **Atelier 3D.** La file d’attente permet de préparer plusieurs impressions et de les envoyer une à une. Les originaux d’impression peuvent être archivés et retrouvés. Si le transfert de l’ancien matériel MQTT est différé, sa cause apparaît dans l’Atelier et dans le Journal privé. (#406, #411, #416, #428)
- **Coffre.** Le coffre protège désormais aussi les réglages et liens privés de Fichiers, les abonnements d’Actualités, le catalogue, les accès du portail, les réglages Maison concernés et le compte Atelier. Le compte administrateur rejoint le coffre en conservant le mot de passe et la double vérification déjà configurés. (#432, #380)
- **Rangement des données.** L’installation peut activer le rangement versionné après avoir créé une archive chiffrée vérifiée. Le guide explique comment préparer la migration et revenir au rangement précédent. (#343)
- **Tests.** Les serveurs fictifs s’arrêtent avant le nettoyage des données de test. (#408)

### À vérifier par le propriétaire

- Dans une nouvelle session, connectez-vous à l’administration HTTPS avec votre mot de passe puis un code de votre application de double vérification. Vérifiez que vous retrouvez les Réglages privés et confirmez le résultat.
- Une fois la reconnexion validée, ouvrez Fichiers et Actualités pour retrouver vos dossiers, vos liens et vos abonnements. Vérifiez aussi l’App Store et la disposition de l’accueil.
- Examinez les prises Ethernet et le Wi-Fi dans Freebox. Dans l’Atelier, ouvrez l’état MQTT, la file d’attente et les originaux. Une simple consultation suffit.

## 0.2.32

- **Accueil et Dock.** L’accueil reprend les repères de l’iPad. Le Dock, la recherche, les widgets et les fenêtres ont été harmonisés, avec des ajustements de lisibilité en thème clair et sombre. (#286, #305, #314)
- **Apps.** PlayStation et Xbox ont chacune leur apparence. Freebox présente plus clairement l’état de la ligne. Synology renouvelle la façade de ses baies. Serveur met en avant ce qui tourne et donne accès aux détails. (#322, #325, #330, #335)
- **Icônes.** Les anciens raccourcis TV et Apple TV suivent le thème. Le portail charge la bonne version des images après une mise à jour. Freebox reçoit un nouveau pictogramme, et Cross-seed, Profilarr Parser, Imagemaid et FlareSolverr ont chacun leur icône. (#346, #348, #364, #369, #373)
- **Widgets et Calendrier.** Les mesures occupent mieux la hauteur des petits widgets de conteneur. Le mois affiche six semaines et la pastille du jour reste dans sa case en vue Année. (#350, #356)
- **Maison.** Les relevés d’énergie sont alignés sur les bonnes périodes. Sur grand écran, les vues d’énergie et des pièces tiennent mieux dans la fenêtre. Le journal d’activité est paginé, la caméra de l’imprimante apparaît dans Maison et les alias des lumières sont conservés dans le coffre. (#362, #370, #372, #375, #378, #382)
- **Fichiers.** Les menus s’ouvrent près de leur bouton dans Safari. (#363)
- **Serveur et Synology.** Serveur présente les mesures et les rubriques sur un seul écran et conserve la position dans les inventaires longs. Les onglets Synology s’ouvrent en haut et la façade présente les baies ensemble. (#376, #384, #393)
- **App Store.** L’App Store est accessible comme une app depuis une page privée. (#386)
- **Atelier 3D, suivi.** Retrouvez le parc de Kobra, le détail d’une impression, la recherche par dates, les fiches et les tendances quotidiennes. L’Atelier signale les écarts de chauffe et propose un catalogue de filaments. (#303, #306, #308, #317, #318, #319)
- **Atelier 3D, fichiers.** Consultez les aperçus et les originaux Cloud, ainsi que les fichiers internes et USB de l’imprimante. Lorsque les commandes sont activées, un administrateur peut déposer un G-code et gérer les fichiers Cloud, y compris les déplacements et suppressions groupés. (#320, #323, #326, #332, #365)
- **Atelier 3D, ACE et caméra.** Les commandes ACE ajoutent le réglage du remplacement automatique et la configuration des bobines sans RFID. Une session administrateur permet d’ouvrir la caméra d’une Kobra S1 compatible d’un clic, même quand les commandes sont désactivées. Le flux s’arrête à la fermeture ou automatiquement après trois minutes au maximum. Les commandes ACE restent désactivées par défaut. (#327, #328, #336)
- **Aperçu visiteur.** L’éditeur permet de revoir ce que verront les visiteurs avant de publier une disposition. (#312)
- **Suggestions de services.** Docker peut proposer des services d’après les étiquettes des conteneurs détectés. (#293)
- **Chargement.** Plusieurs icônes ont été allégées, les centres privés et les polices des rapports sont chargés à la demande, et les ressources Web versionnées sont mieux mises en cache. (#292, #296, #300, #302, #310)
- **Images Docker.** Une installation qui se passe des trois modules Python et de go2rtc peut utiliser une image environ 51 % plus petite sur amd64. L’image complète conserve toutes ses apps et la même taille mesurée. Le guide d’installation explique comment choisir une variante. (#339)
- **Coffre.** Les accès peuvent être exportés dans une archive chiffrée et restaurés. L’Atelier peut installer et conserver le matériel nécessaire à MQTT dans le coffre. (#367, #377)
- **Stockage et vérifications.** Un outil hors ligne permet de préparer un rangement versionné et de revenir à l’ancien. Cette version ne l’active pas automatiquement. Les tests de l’aperçu visiteur et des partages ont été renforcés. (#315, #316, #333)

## 0.2.31

- **Températures du serveur.** L’app Serveur affiche une courbe par capteur de température que le système rend accessible. (#280)
- **Historique dans Maison.** Ouvrez la fiche d’un appareil pour retrouver ses propres changements d’état. (#284)
- **Séchage ACE.** Quand les commandes sont activées, un boîtier compatible peut démarrer ou arrêter un cycle de séchage après confirmation. (#282)
- **Filament ACE.** Quand les commandes sont activées et que l’imprimante est au repos, l’Atelier peut charger le filament d’une bobine ou décharger le filament en place. Chaque mouvement demande une confirmation. Les commandes ACE restent désactivées par défaut. (#285)
- **Chargement du portail.** Les feuilles de style et scripts compatibles sont envoyés en gzip quand le navigateur le demande. (#288)
- **Fonds privés.** Le portail charge un fond privé au moment de l’afficher. (#290)

## 0.2.30

- **Ventilation de l’Atelier 3D.** Suivez la vitesse des ventilateurs quand l’imprimante la transmet. (#245)
- **Températures de l’Atelier 3D.** Consultez les températures mesurées, les températures demandées par l’imprimante et leur évolution sur les courbes. (#247)
- **Erreurs de l’imprimante.** Les erreurs signalées par la machine sont visibles dans l’Atelier. (#249)
- **Fichiers de l’Atelier 3D.** Parcourez les dossiers et les fichiers du Cloud Anycubic. (#262)
- **Commandes de l’Atelier 3D.** La reprise et l’arrêt rejoignent la pause. Pour arrêter une impression, saisissez `ARRÊTER`. Pour lancer un fichier Cloud, Iportail vérifie l’état de l’imprimante et vous demande de saisir `PLATEAU DÉGAGÉ`. Ces commandes restent désactivées par défaut. (#260, #279)
- **Recherche dans Actualités.** La recherche dans les titres et les résumés utilise un nouvel index. Iportail le construit à la première ouverture de la base existante. (#261)
- **Filtres et abonnements Actualités.** Enregistrez vos filtres dans l’espace privé et importez une liste d’abonnements depuis un fichier OPML. (#263, #269)
- **Apparence.** Le portail et les apps partagent les mêmes réglages visuels. Tous les widgets utilisent désormais un fond commun en thème clair et sombre. (#266, #276)
- **État du service.** Depuis une carte compatible, ouvrez la fiche privée pour voir l’état du service, le dernier contrôle, la dernière mesure réussie et les cartes liées. Une alerte de supervision permet d’ouvrir directement la fiche de son incident. (#275, #278)
- **Sauvegarde.** Un outil permet de sauvegarder le volume Iportail hors ligne dans une archive chiffrée et de vérifier son intégrité à la restauration. (#277)
- **Entretien du portail.** De nouveaux tests vérifient les fonctions disponibles selon le rôle et les modules installés. Iportail utilise un point commun pour retrouver ses fichiers de données à leur emplacement habituel. (#267, #268)

## 0.2.29

- **Widgets.** Les mesures compatibles s’actualisent à un rythme partagé qui peut descendre à cinq secondes. Le widget Sonarr sollicite moins le service lorsque ses statistiques suffisent. (#145, #176)
- **Widgets retirés.** Les cartes Réseau domestique, Serveur et Températures des équipements sont retirées du catalogue et des anciennes dispositions. (#253)
- **Région.** Le portail tient compte de la langue et du fuseau du navigateur pour les formats automatiques. Le fuseau choisi s’applique aussi aux dates des consoles. (#155)
- **Interface.** Les commandes tactiles restent plus faciles à atteindre avec le zoom du portail. La rubrique « Nouveautés » est mise en avant. (#248)
- **Icônes.** Les apps natives, le Guide et les dossiers reçoivent de nouvelles icônes. Les services et les conteneurs ont aussi des variantes claires et sombres, avec le logo officiel quand son usage est permis et un dessin Iportail dans les autres cas. Les choix déjà enregistrés sont conservés. (#151, #199, #175)
- **Atelier 3D.** Suivez les bobines par emplacement ACE. L’atelier indique quand la connexion MQTT répond ou reste silencieuse. Les poids en grammes s’affichent lorsque les données nécessaires sont disponibles. Le Résumé montre aussi le temps restant estimé, les couches et les phases telles que le téléchargement, la chauffe ou le nivellement. (#234 à #237, #239)
- **Commandes de l’Atelier 3D.** La première commande permet de mettre en pause une impression Kobra S1 après activation explicite sur une instance privée et confirmation. Les commandes restent désactivées par défaut (`ATELIER3D_COMMANDES=0`). (#259)
- **Matériel de l’installation.** Réseau affiche le nom et les ports du commutateur configuré ou détecté. Les vues des appareils utilisent le modèle remonté lorsqu’il est connu, et Synology présente les baies observées. Sur un portail neuf, la météo attend le choix d’une ville. (#231)
- **Première installation.** Un guide explique comment démarrer le portail et conserver ses données. L’assistant de création du compte protège le code d’installation et exige un second facteur en production. Le parcours d’une instance vierge est testé dans Chromium et WebKit. (#180, #232, #233)
- **Sécurité et stockage.** L’image exclut les fichiers d’état privés et vérifie les empreintes des dépendances installées. L’administration dispose d’un profil HTTPS avec des hôtes et relais explicites. Le portail attend un proxy Docker qui filtre les réponses, et les intégrations privées utilisent des destinations déclarées. Fichiers borne les transferts et conserve une réserve de disque. (#178, #240 à #244)
- **Compatibilité Docker et Hue.** Un proxy Docker partagé peut continuer à servir les widgets après vérification de son refus d’écriture. Un pont Hue local peut être reconnu en HTTPS par l’empreinte approuvée de son certificat. (#256, #257)

## 0.2.28

- **Atelier 3D.** Retrouvez l’historique Cloud de la Kobra sélectionnée, avec recherche par nom, filtre d’état sur la page affichée et pagination. Le Résumé présente les statistiques transmises par Anycubic. Des jauges indiquent l’avancement de l’impression et le filament restant dans chaque emplacement ACE lorsque ces données sont disponibles. (#98)
- **Certificats MQTT.** Dans les Réglages de l’Atelier 3D, la section « Certificats MQTT » permet de récupérer ou de remplacer les certificats utilisés pour la connexion à Anycubic. Le suivi propose aussi la récupération si les fichiers manquent. Après l’installation, seul le lecteur de l’Atelier redémarre. Si plusieurs Kobra sont associées, choisissez à nouveau celle à afficher. (#131)
- **Widgets Docker.** Les cartes des conteneurs retrouvent le fond translucide commun aux autres widgets, en thème clair et sombre. (#134)
- **Journal des connexions.** Dans les Réglages, le Journal présente un bilan sur 24 heures et 7 jours, les sessions actives et un historique paginé. Une fiche par événement indique les détails disponibles, comme l’heure, l’appareil et le navigateur. (#139)
- **Réseau et Freebox.** La carte représente les ports Ethernet détectés, place le switch Netgear sur le port Freebox configuré et regroupe les deux liens d’un NAS agrégé. Les appareils derrière le switch peuvent apparaître sur sa branche quand leur port exact est inconnu. (#138)
- **Maison et Énergie.** Le bilan affiche aujourd’hui, hier et le mois en cours, ainsi que la dernière mise à jour Linky. Les graphiques précisent les dates, les unités et les moyennes. Si le tarif Enedis manque, le prix du kWh peut être saisi pour estimer le coût hors abonnement. (#143)
- **Fermer Maison.** La croix propre à Maison disparaît. Utilisez le trait d’accueil en plein écran, la commande « Fermer » en mode Fenêtres ou la touche Échap. À la fermeture, le focus revient à l’icône qui a ouvert Maison. (#152)
- **App Store.** Réglages > Apps permet de découvrir les modules, de parcourir les catégories, de rechercher une app et de retrouver les apps installées. Chaque fiche présente les prérequis, les dépendances et la version. Les modules optionnels peuvent être désinstallés en conservant leurs données. (#135)
- **Imprimante HP.** HP devient installable depuis Réglages > Apps sur un portail neuf. Les installations existantes conservent leurs données, leurs raccourcis et l’état d’activation de HP. Le widget d’encre reste disponible si l’app est retirée. (#154)
- **Widget Sonarr.** Les formats moyen et grand affichent huit mesures : CPU, mémoire, débit entrant et sortant, épisodes recherchés et manquants, téléchargements en attente et séries. Le petit format conserve ses quatre mesures. (#136)
- **Fichiers.** À l’ouverture, l’app vérifie que le dossier de fichiers est séparé des données privées du portail. Elle refuse les dossiers qui se recouvrent, y compris si un autre chemin désigne le même dossier. (#156)
- **Administration.** Le mode sans mot de passe est réservé aux essais locaux. En production, la connexion est obligatoire. Pour afficher une clé du coffre ou exporter les clés, il faut avoir ouvert une session avec son compte. L’export demande aussi le mot de passe. (#127, #128)
- **Protection des actions dans les apps.** Quand une action modifie des données, Iportail vérifie désormais un jeton lié à votre session. Ce contrôle protège contre les demandes lancées à votre insu depuis un autre site. (#153)
- **Entretien du portail.** Le code de l’Atelier 3D, du catalogue, de la supervision et de plusieurs apps a été simplifié. Cela concerne notamment Serveur, HP, Freebox, Xbox, PlayStation, Horloge et Maison. Ces nettoyages conservent les fonctions existantes. (#95, #96, #97)
- **Contributions GitHub.** Des formulaires en français aident à signaler un bug ou proposer une amélioration. Un modèle de demande de modification aide à indiquer les vérifications effectuées. (#122)
