# Actualisation des widgets

## Réglage et fonctionnement

Dans les Réglages privés, ouvrir **Écran d’accueil**, puis **Widgets**. Dans les Réglages visiteur, ouvrir **Général**, puis **Widgets**. Le choix de 5, 10, 30 ou 60 secondes est propre au navigateur. Les autres onglets de ce navigateur reprennent le choix. Le mode économie de données, lorsqu’il est signalé par le navigateur, porte le rythme à 30 secondes au minimum.

Un minuteur déclenche les lectures des widgets visibles. Les widgets qui affichent la même réponse se la partagent dans l’onglet. Quand on revient à un widget ou à un onglet, la dernière réponse encore fraîche est réutilisée immédiatement. Sinon, une lecture part dès le retour. Les erreurs espacent les tentatives et l’en-tête HTTP `Retry-After` est respecté lorsqu’il est fourni.

Le serveur protège les appareils indépendamment de ce que demande le navigateur. Les consultations concurrentes rejoignent le même chargement, et les échecs sont temporisés eux aussi. Les sorties privées et les images de caméra conservent leurs contrôles de session. Les erreurs des caches sont inscrites dans les journaux à fréquence limitée, avec des messages génériques.

Des requêtes HTTP courtes sont utilisées avec la visibilité de l’onglet et l’intersection du widget avec l’écran. Safari sur iPad dispose de ces mécanismes sans service worker. Des événements poussés par le serveur maintiendraient des connexions ouvertes et les sources devraient toujours être interrogées. En HTTP/1.1, les connexions SSE ont de plus un plafond par navigateur et par domaine, partagé entre les onglets. Les requêtes courtes permettent de suspendre la collecte quand personne ne regarde le widget. [Visibilité de la page](https://developer.mozilla.org/en-US/docs/Web/API/Page_Visibility_API), [IntersectionObserver](https://developer.mozilla.org/en-US/docs/Web/API/Intersection_Observer_API), [limites de SSE](https://developer.mozilla.org/en-US/docs/Web/API/Server-sent_events/Using_server-sent_events).

Un âge affiché à côté de chaque widget pourrait confondre l’heure de la réponse du portail et l’heure du relevé d’origine. Les horodatages déjà présents, notamment dans les graphes de supervision et l’Atelier 3D, conservent leur sens.

## Inventaire

Les cadences précédentes sont celles de la base de départ `f221138`. Les valeurs indiquées côté serveur représentent des durées de cache ou des rythmes de collecte. Les sources sont définies dans [les widgets](../web/public/widgets.js), [les lecteurs publics](../server/sources/index.js), [les lecteurs privés](../server/prive/sources/index.js) et les modules concernés. Des vues différentes peuvent lire la même source avec leurs propres délais d’affichage.

| Widget ou affichage | Navigateur avant | Serveur avant | Cadence retenue et justification |
| --- | ---: | --- | --- |
| Horloges analogique, numérique et villes, heure et date de la barre d’état | 1 s, 1 min, 1 min et 15 s | Aucun appel | Calcul sur l’appareil. Les horloges gardent leur rythme. |
| Météo, tous formats, et horaires de lever/coucher pour le thème automatique | 5 min, horaires 10 min | Open-Meteo 10 min et 30 s après échec. Vigilance 5 min et 30 s après échec | Internet. Open-Meteo garde 10 min, même après un échec. La vigilance garde 5 min et peut relire à la fin de validité d’un bulletin. L’appel commun suit le cache météo de 10 min. |
| Ajouts récents Plex et livres Kavita, avec affiches | 2 min | 90 s pour les listes. Images 5 min | Réseau de la maison. 90 s pour les listes, y compris en échec. Les affiches gardent 5 min. Une connexion Kavita peut précéder la consultation des livres. |
| Lecture Plex | 10 s | Cache de 30 s. La vue publique et la vue privée partagent le lecteur | Réseau de la maison. 5 s pour la lecture en cours, une route Plex de sessions en cache, plus les affiches chargées séparément. |
| Classement, historique et activité Plex/Tautulli | 5 min, 10 min | 10 min pour la collecte sur plusieurs mois. Le classement lit la même collecte | Réseau de la maison. 10 min pour éviter plusieurs lectures d’un historique volumineux. |
| Sorties | 5 min avec reprise initiale à 15 s sur panne | 30 s pour le calendrier du widget public. Le lecteur privé des sorties riches a son propre cache de 30 s par section | Réseau de la maison. 5 min pour le widget Sorties. Sonarr, Radarr et Seerr peuvent fournir leurs résumés à 30 s. Le Calendrier interactif garde son cache de 10 min par période. |
| Disques du serveur et baies Synology | 2 min | 30 s par source. Synology servait jusqu’à 10 min de données en cas d’échec | Lecture locale des disques et appel DSM sur le réseau de la maison. 2 min pour chaque widget de disques. Les cartes serveur ont leurs propres relevés, ci-dessous. |
| Conteneurs, cartes Docker individuelles, mesures Docker dans les cartes de service | 5 s | Cache 5 s. Une liste et jusqu’à une mesure par conteneur actif, bornées à 100 conteneurs et 8 lectures par lot | Socket local. 5 s, en partageant la liste et les mesures Docker entre widgets. La lecture ponctuelle de statistiques utilise le mode `one-shot` de Docker. |
| Santé des conteneurs | 5 s | Cache 5 s. Une seconde liste et jusqu’à une inspection par conteneur | Socket local. État de la liste à 5 s, inspections et compteurs de redémarrage à 15 s, liste des images à 60 s lorsque le détail est ouvert. |
| Services Plex, Kavita, Tautulli, Gluetun, qBittorrent, Prowlarr, Sonarr, Radarr, Seerr et Posterizarr | 5 s pour les cartes de service | Lecteurs natifs 30 s, sections riches 30 s. Plusieurs appels possibles par collecte | Réseau de la maison. 30 s. Les files, sorties et statistiques conservent des lectures distinctes là où leurs données diffèrent. |
| Autres cartes de service, y compris services importés du catalogue et infrastructure | 5 s | Cache natif 30 s. Catalogue déclaratif 5 s, ancien cache abandonné sur erreur | Réseau de la maison ou Internet selon l’adresse renseignée. 30 s minimum par défaut. Pour une intégration importée, la limite du fournisseur dépend du service configuré. |
| Appareil simple Netgear, pastilles Freebox, Netgear et imprimante | 15 s pour la carte, 60 s pour les pastilles | Sondes 15 s | Réseau de la maison. La carte et les pastilles partagent la sonde, avec leurs rythmes de 15 et 60 s. Une simple connexion suffit pour une sonde. |
| Imprimante HP et Apple TV | 30 s sur leurs widgets, 5 s dans certaines cartes de service | 30 s, en plus de la gestion des mesures d’encre IPP et de la liaison locale Apple TV | Réseau de la maison. 30 s, pour tenir compte notamment de la sortie de veille de l’imprimante. |
| PlayStation | 30 s sur le widget | 30 s pour la carte, présence native jusqu’à 60 s, profil 15 min. Ancien délai global de 60 s après une erreur | Internet. 2 min pour la carte, 15 min pour le profil natif. PSNAWP est une bibliothèque non officielle qui applique son propre budget par requête et documente le risque de limitation ou de suspension. |
| Xbox | 30 s sur le widget | 30 s pour la carte, présence native jusqu’à 60 s, profil 15 min | Internet. 2 min pour la carte, 15 min pour le profil. Microsoft indique des limites par titre, par compte et par opération. Les délais de reprise fournis par le service sont respectés dans le cache natif. |
| Carte Freebox, carte Serveur Nexus, carte Synology, vue Machines | 15 à 30 s selon la carte, 60 s pour Machines | Cartes serveur 15 s, API Freebox native 10 s par chemin, Machines agrège les cartes et une lecture locale | Lecture locale et réseau de la maison. Freebox via son service reste à 30 s, cartes serveur 15 s, Machines 60 s. |
| Réseau et topologie Freebox | 30 s pour le widget Réseau | Hôtes 15 s et Freebox 10 s par chemin. Interfaces DSM 5 min | Réseau de la maison. Widget 15 s. Le cache de topologie mutualise les consultations, avec 5 min pour les interfaces DSM. |
| Supervision des services et sauvegardes | 60 s | Sondes des services toutes les 30 s, stockage des résultats et lecture locale | Une sonde de réseau peut être nécessaire au cycle serveur. L’affichage lit les résultats à 60 s. |
| Graphes CPU, mémoire, réseau, disques, débits Freebox, équipements et températures | 60 s | Lecture de l’historique local, pas de 5 min pour la collecte de supervision | Lecture locale, 60 s. Le rythme de l’affichage s’ajuste au relevé déjà disponible. |
| Activité des appareils et journal | 30 s pour le widget, journal à l’ouverture | Lecture des relevés locaux, provenant du cycle de supervision ou des commandes | Lecture locale. 30 s pour le widget, journal sur demande. |
| Lumières Hue et AiDot | 10 s, relecture après commande | État partagé 5 s. Inventaire AiDot 15 s en succès, découverte LAN 30 s, puissance AiDot 6 h | Pont Hue et lampes sur le réseau de la maison. 5 s pour l’état partagé. L’inventaire et les protections du compte AiDot conservent leurs propres cadences. |
| Consommation Maison | 60 s | Agrégation à partir des états et du stockage d’énergie, relevé de 60 s | Lecture locale pour le widget. 60 s. Les lectures des appareils restent pilotées par leurs sources. |
| Électricité Enedis, résumé, courbe, heures creuses et coûts | 15 min | Quatre passages programmés à 0 h, 8 h, 12 h et 21 h, stockage local. Les lectures du widget consultent le cache après l’amorçage | Internet pour la collecte et lecture locale pour le widget. Un passage quotidien à midi, heure de Paris, et rattrapage si nécessaire au démarrage. La donnée Enedis est quotidienne. Les contrôles explicites de connexion peuvent déclencher une lecture. |
| Actualités publiques et privées, pastille de non lus | 2 min | Consultation des résultats déjà stockés. Flux toutes les 30 min, cache de publication 2 min | Lecture locale pour l’affichage. 2 min pour les widgets et la pastille, 30 min pour les flux Internet. Les articles et illustrations ont leurs propres caches et limites. |
| Caméras, miniatures | 15 s | Une lecture en vol par caméra et 0,9 s de cache sur succès | Réseau de la maison ou relais local. 15 s pour les aperçus. Cache JPEG partagé de 900 ms, succès ou échec, pour que le direct de secours puisse recevoir de nouvelles images. Le flux vidéo garde ses limites de sessions. |
| Vitrine des widgets publiés | 15 s | Projection publique minimale, cache 15 s | 15 s pour la projection, lecture en vol partagée par identifiant de vitrine. L’origine des données garde sa cadence propre. |
| Atelier 3D, application | 20 s vers le portail pendant l’ouverture de la fenêtre | Lecteur Python avec état MQTT et collecte HTTP espacée d’au moins 60 s | Internet pour Anycubic, socket local entre le portail et le lecteur. Le module conserve sa protection de 60 s, une pause plus longue sur refus de session et le délai demandé sur limitation. Aucun widget Atelier 3D n’est enregistré sur l’accueil actuel. |

Les cadences partagées sont déclarées dans [le registre des sources](../web/public/cadences-sources.js). Les limites des lecteurs spécialisés sont définies près de leurs collectes. Les chiffres retenus pour le réseau domestique sont des choix de charge pour Iportail. La durée minimale prudente d’un service Internet sans quota officiel connu reste une estimation, notamment pour AiDot et Anycubic.

- **Météo**. Le plan gratuit Open-Meteo indique notamment 10 000 unités d’appel par jour et 5 000 par heure. Le coût d’une requête dépend du nombre de variables et de jours demandés. Dix minutes donnent au plus 144 appels de prévisions par jour et par instance. [Tarifs et unités Open-Meteo](https://open-meteo.com/en/pricing).
- **Docker**. L’API sépare la liste des conteneurs, les statistiques et l’inspection détaillée. Le nombre d’appels de statistiques dépend du nombre de conteneurs actifs. [Documentation Docker Engine](https://docs.docker.com/reference/api/engine/version-history/).
- **Consoles**. PSNAWP décrit un espacement par requête, distinct des collectes complètes. Microsoft documente le plafonnement Xbox ainsi que les temps de reprise à respecter. Une cadence de deux minutes pour le widget est un choix prudent pour les comptes liés. [Documentation PSNAWP](https://psnawp.readthedocs.io/en/stable/generated/psnawp_api.psnawp.html), [limites Xbox](https://learn.microsoft.com/en-us/gaming/gdk/docs/services/develop/best-practices/live-fine-grained-rate-limiting).
- **Enedis**. Le catalogue Data Connect décrit des données quotidiennes, y compris les courbes détaillées à un pas infrajournalier. [Catalogue Data Connect](https://www.enedis.fr/media/1924/download#page=15).
- **Anycubic**. La limite appliquée par Iportail est celle du [lecteur Atelier 3D](../modules/atelier3d/serveur/lecteur.py). Une intégration tierce documente également un espacement prudent du trafic HTTP. [Intégration Anycubic Cloud Connect](https://github.com/IceSlam/ha-anycubic-cloud-connect).

## Mesures locales

Le banc compare `origin/main` au commit de base `2f81b4e` à la version avec l’ordonnanceur. Chaque essai se déroule pendant environ 62 secondes après le chargement, dans deux onglets Chromium que le navigateur signale visibles. L’accueil privé contient dix cartes, dont quatre consomment les mêmes statistiques Docker. Les deux essais utilisent trois conteneurs simulés. Le navigateur coupe les requêtes vers les adresses hors de l’instance locale. Les appels Docker et les réponses HTTP des sources sont simulés. Les compteurs du tableau sont ramenés à une minute.

| Mesure | Avant, par minute | Après, par minute |
| --- | ---: | ---: |
| Navigateur, ensemble des requêtes API des deux onglets | 103,5 | 79,3 |
| Navigateur, statistiques Docker | 46,4 | 23,2 |
| Navigateur, santé Docker | 23,2 | 23,2 |
| Navigateur, centre de notifications | 15,5 | 15,5 |
| Navigateur, aperçu caméra | 7,7 | 7,7 |
| Navigateur, carte Seerr | 4,8 | 3,9 |
| Navigateur, énergie Maison et deux pastilles d’appareils | 5,8 | 5,8 |
| Serveur, liste Docker | 18,4 | 11,6 |
| Serveur, statistiques individuelles Docker | 29,0 | 34,8 |
| Serveur, inspections détaillées Docker | 26,1 | 11,6 |
| Serveur, total Docker | 73,5 | 58,1 |
| Serveur, caméra simulée | 3,9 | 3,9 |
| Serveur, Seerr simulé | 1,9 | 3,9 |
| Serveur, météo simulée, après le chargement | 0 | 0 |

Sur les 62 secondes, le processus Node a consommé **71,8 ms puis 60,2 ms de CPU**. Sa mémoire résidente moyenne était de **48,8 puis 52,4 Mio**, avec des pics de **54,0 puis 53,7 Mio**. Les requêtes API ont baissé de 23 % et les appels Docker de 21 %. Les statistiques individuelles ont été prises plus régulièrement, tandis que le nombre d’inspections a baissé. Le nombre de lectures Seerr varie avec la phase de son cache de 30 secondes et le nombre de requêtes par projection. La météo a été lue au démarrage des deux essais, en dehors de la fenêtre comparée. Les sources à plusieurs minutes ou à collecte quotidienne sont vérifiées par les tests de leurs délais, au-delà de cette courte fenêtre.

## Recette de rendu

Chromium et WebKit ont été testés sur des fenêtres de 390 × 844, 834 × 1 194 et 1 440 × 900 pixels, en clair et en sombre. La recette vérifie le chargement des cartes, le défilement sans débordement horizontal de la page, l’absence de requête vers le widget de la page hors écran, le choix dans Réglages, sa persistance locale, le focus du champ et la taille de sa cible tactile. Elle ouvre les Réglages depuis le Dock au tactile sur les formats téléphone et tablette. WebKit a été exécuté sur le poste de test, en dimensions simulées. Les mesures de charge et la recette utilisent le portail local avec des réponses fictives. Le NAS, l’iPad, les caméras, l’imprimante et les comptes Internet réels sont hors du périmètre des essais.
