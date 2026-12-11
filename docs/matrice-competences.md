# Matrice des compétences et des tests

Référence issue de l’inventaire « Iportail — État des lieux et plan de réorganisation », relue sur la base de travail qui intègre #96 et #97. Les références sont des fichiers découverts par `npm test`. La comparaison des identifiants de référence, des manifestes et des fichiers de test se lance aussi avec `node --test test/competences.test.js`.

Pour une construction qui omet volontairement une application, déclarer son identifiant dans `MODULES_DESACTIVES`. Le contrôle conserve la ligne dans la matrice et accepte l’absence du manifeste et des tests propres au dossier omis. Les tests d’un module livré restent exigés même si son exécution est désactivée.

La couverture indiquée repose sur des simulations ou des tests de logique. Pour les recettes visuelles, lancer par exemple `env PLAYWRIGHT_MODULE=/chemin/vers/playwright/index.mjs node test/widgets-variantes-rendu.mjs`, ou toutes à la suite avec `npm run recettes`. Sans navigateur, une recette échoue ; `RECETTE_SANS_NAVIGATEUR=1` la saute explicitement (« IGNORÉE », code 77). Elle ne passe jamais pour réussie. Les vérifications Safari, appareils, NAS, box, consoles et services connectés demandent une recette distincte. Les tests Python de l’Atelier 3D se lancent avec la commande de son README.

## Applications

| Identifiant | Compétence | Tests Node |
|---|---|---|
| `app/actualites` | RSS et Atom, recherche, catégories, lecture, favoris, archives, miniatures, aperçu public, OPML | `test/actualites.test.js`, `test/actualites-reglages.test.js`, `test/actualites-publiques.test.js`, `test/actualites-images.test.js` |
| `app/airvpn` | Consultation privée du tunnel Gluetun et du compte AirVPN | `test/modules-natifs.test.js` |
| `app/appstore` | App Store privé : catalogue, Obtenir, Ouvrir, fiches et placement unique à la migration | `modules/appstore/tests/appstore.test.js`, `test/appstore-disposition.test.js`, `test/appstore-visiteur.test.js`, `test/catalogue-apps.test.js` |
| `app/appletv` | Découverte, média en cours, télécommande et saisie | `test/appletv-decouverte.test.js`, `test/appletv-companion.test.js`, `test/appletv-http.test.js`, `test/telecommande.test.js` |
| `app/assistant` | Aperçu des données masquées, envoi confirmé, commandes Maison et bilan privé | `modules/assistant/tests/envoi.test.js`, `modules/assistant/tests/demandes.test.js`, `modules/assistant/tests/module.test.js` |
| `app/atelier3d` | Cloud, diagnostic, Kobra, ACE, impression, ventilation, températures et commandes | `modules/atelier3d/tests/module.test.js`, `modules/atelier3d/tests/diagnostic.test.js`, `modules/atelier3d/tests/commandes.test.js` |
| `app/calendrier` | Vues de dates, sorties et échéances privées | `test/calendrier.test.js`, `test/calendrier-vues-111.test.js`, `test/echeances.test.js` |
| `app/fichiers` | Navigation, favoris, aperçu, édition, envoi, ZIP, transferts, corbeille et partages | `test/fichiers.test.js`, `test/fichiers-interface.test.js`, `test/fichiers-securite.test.js`, `test/durabilite-fichiers.test.js`, `test/partages.test.js`, `test/transferts-partages.test.js` |
| `app/freebox` | Freebox et Réseau, fibre, stockage, appels, appareils, découverte et Player | `test/freebox-native.test.js`, `test/freebox.test.js`, `test/reseau-126.test.js`, `modules/freebox/tests/reseau-carte.test.js` |
| `app/horloge` | Horloges locales et mondiales, fuseaux et changements d’heure | `test/apps-horloge-meteo.test.js`, `test/widgets-variantes.test.js` |
| `app/hp` | État et niveaux de cartouches, activation et migration du catalogue | `test/ipp-natif.test.js`, `test/hp-ledm.test.js`, `test/migration-hp.test.js` |
| `app/maison` | Lumières, intensité, scènes, commandes groupées, activité, caméra et énergie | `test/lumieres-natives.test.js`, `test/scenes-http.test.js`, `test/maison-commandes.test.js`, `test/activite-tableaux.test.js`, `test/camera-portail.test.js`, `test/energie-maison.test.js` |
| `app/musique` | Bibliothèque Plex, lecture privée et écoute publique bornée, toujours permise | `modules/musique/tests/api.test.js`, `modules/musique/tests/modele.test.js` |
| `app/notifications` | Historique privé de 7 jours, lu ou non lu, effacement hors sécurité, pause Discord par source | `modules/notifications/tests/api.test.js`, `test/notifications-api.test.js`, `test/notifications-historique.test.js` |
| `app/meteo` | Conditions, prévisions, détail et vigilance | `test/meteo.test.js`, `test/vigilance.test.js`, `test/meteo-vigilance-widget.test.js` |
| `app/playstation` | Profil, présence, jeux, trophées, accès natif et PSNAWP | `test/consoles-natives.test.js`, `test/playstation-psnawp.test.js`, `test/playstation-rendu.test.js` |
| `app/serveur` | Machines, stockage, réseau, thermique, historique et conteneurs | `modules/serveur/tests/serveur-modele.test.js`, `test/serveur-rendu.test.js`, `test/conteneurs-detail.test.js`, `test/supervision-thermique.test.js` |
| `app/synology` | NAS, volumes, baies, RAID, sauvegardes et projection publique | `modules/synology/tests/module.test.js`, `test/synology-sante.test.js`, `test/supervision-synology.test.js`, `test/disques-synology-public.test.js` |
| `app/xbox` | Liaison, profil, présence, jeux et succès | `test/xbox-liaison.test.js`, `test/xbox-modele.test.js`, `test/consoles-natives.test.js` |
| `app/guide` | Guide optionnel, intégrité, installation et désactivation | `test/catalogue-apps.test.js`, `test/catalogue-apps-interface.test.js` |

## Widgets et accueil

| Identifiant | Compétence | Tests Node |
|---|---|---|
| `widget/horloge` | Cadrans clair et sombre, ville, mondiale et numérique historique | `test/widgets-variantes.test.js`, `test/competence-placements.test.js` |
| `widget/meteo` | Conditions, heures, cinq jours, vigilance | `test/widgets-variantes.test.js`, `test/meteo-vigilance-widget.test.js`, `test/competence-placements.test.js` |
| `widget/sorties` | Sorties et Calendrier | `test/calendrier.test.js`, `test/sources.test.js` |
| `widget/disques` | Serveur, Synology et vitrine filtrée | `test/disques-synology-public.test.js`, `test/vitrine-http.test.js`, `test/competence-placements.test.js` |
| `widget/medias` | Plex en cours, ajouts, classement, activité et lectures Kavita | `test/medias.test.js`, `test/sources.test.js`, `test/vitrine.test.js` |
| `widget/actualites` | Actualités publiques et ancien type privé | `test/actualites-publiques.test.js`, `test/actualites-images-rendu.test.js`, `test/competence-placements.test.js` |
| `widget/maison` | Consommation, lumières, caméra et activité | `test/cartes-maison.test.js`, `test/camera-mse.test.js`, `test/activite-source.test.js`, `test/maison-commandes.test.js` |
| `widget/linky` | Consommation, puissance, historique, coût, HC/HP, comparaisons et taxes | `test/widgets-enedis-rendu.test.js`, `test/electricite-modele.test.js`, `test/enedis.test.js`, `test/competence-placements.test.js` |
| `widget/appareils` | Freebox, Synology, HP, consoles, Apple TV et Réseau dans Freebox | `test/appareils-riches.test.js`, `test/widgets-variantes.test.js`, `test/reseau-126.test.js` |
| `widget/serveurs` | Résumé, stockage, thermique et réseau du serveur, quatre variantes Synology et quatre Freebox | `test/widgets-variantes.test.js`, `test/widgets-stats.test.js`, `test/synology-sante.test.js`, `test/competence-placements.test.js` |
| `widget/conteneurs` | Machines, liste, santé, conteneur individuel, catalogue, services et Gluetun | `test/conteneurs-sante.test.js`, `test/widgets-services-riches.test.js`, `test/widgets-metriques-en-premier.test.js`, `test/widgets-docker-reseau.test.js`, `test/services-supervision.test.js`, `test/competence-placements.test.js` |
| `widget/graphiques` | CPU, mémoire, réseau, disques, températures et Freebox en 24 h, 7 j et 30 j | `test/widgets-stats.test.js`, `test/stats-petit.test.js`, `test/supervision-thermique.test.js` |
| `widget/placements` | Galerie, tailles, piles, raccourcis et placements | `test/accueil.test.js`, `test/placements-uniques.test.js`, `test/corrections-disposition.test.js`, `test/variantes-137.test.js` |
| `widget/historique` | Conversion des anciens services, anciens types téléchargements/lectures et filtrage des cartes retirées | `test/competence-placements.test.js`, `test/widgets-retires.test.js`, `test/home-assistant-retrait.test.js` |

## Intégrations

| Identifiant | Compétence | Tests Node |
|---|---|---|
| `integration/freebox` | Freebox OS et Player | `test/freebox-native.test.js`, `test/freebox.test.js` |
| `integration/synology` | DSM, stockage et sauvegardes | `test/synology-sante.test.js`, `test/supervision-synology.test.js` |
| `integration/ipp` | IPP et repli HP LEDM | `test/ipp-natif.test.js`, `test/hp-ledm.test.js` |
| `integration/lan` | Découverte et topologie | `test/annonces-lan.test.js`, `test/reseau-126.test.js`, `modules/freebox/tests/reseau-freebox.test.js` |
| `integration/psn` | PlayStation PSN et PSNAWP | `test/consoles-natives.test.js`, `test/playstation-psnawp.test.js` |
| `integration/xbox` | Liaison et lecture Xbox | `test/xbox-liaison.test.js`, `test/consoles-natives.test.js` |
| `integration/appletv` | AirPlay, MRP et Companion | `test/appletv-decouverte.test.js`, `test/appletv-companion.test.js`, `test/telecommande.test.js` |
| `integration/hue` | Pont et commandes Hue | `test/lumieres-natives.test.js`, `test/scenes-http.test.js` |
| `integration/aidot` | AiDot natif et conservation des réglages | `test/aidot.test.js`, `test/aidot-durable.test.js`, `test/aidot-reglages.test.js` |
| `integration/linky` | MyElectricalData, Enedis, cache et synchronisation Linky | `test/enedis.test.js`, `test/enedis-courbe-recente.test.js`, `test/energie-linky.test.js` |
| `integration/anycubic` | Cloud HTTP et MQTT, relayés par le lecteur Python | `modules/atelier3d/tests/module.test.js`, `modules/atelier3d/tests/diagnostic.test.js` |
| `integration/go2rtc` | Caméras RTSP, processus embarqué et externe, HLS et MSE, import historique, pont Apple Maison (HomeKit) | `test/homekit.test.js`, `test/go2rtc-embarque.test.js`, `test/go2rtc-processus.test.js`, `test/camera-hls.test.js`, `test/camera-mse.test.js`, `test/cameras-multiples.test.js`, `test/importer-flux-go2rtc.test.js`, `test/home-assistant-independance.test.js` |
| `integration/medias` | Plex, Tautulli, Kavita, Sonarr et Radarr, images, bilans et sorties | `test/sources.test.js`, `test/medias.test.js`, `test/calendrier.test.js`, `test/bilans-139.test.js`, `test/rapport-png.test.js` |
| `integration/services` | qBittorrent, Prowlarr, Seerr, Posterizarr, Gluetun et Healthchecks | `test/prive-sources.test.js`, `test/prive-sources-2.test.js`, `test/catalogue.test.js`, `test/widgets-services-riches.test.js`, `test/supervision-familles.test.js` |
| `integration/docker` | Docker, Dockhand, cloudflared, Beszel, FileBrowser et cross-seed | `test/conteneurs-routes.test.js`, `test/docker-proxy.test.js`, `test/services-supervision.test.js`, `test/supervision-docker.test.js`, `test/registre.test.js` |
| `integration/hote` | Linux, montages, RAID/SMART, thermique, services système et NAS | `test/supervision-hote.test.js`, `test/supervision-thermique.test.js`, `test/supervision-synology.test.js`, `test/supervision.test.js` |
| `integration/discord` | Salons, essais, regroupement, bilans et limites d’envoi | `test/notifications.test.js`, `test/supervision-alertes.test.js`, `test/rapport-png.test.js` |
| `integration/rss` | RSS, Atom, miniatures, liens externes et catalogue | `test/actualites.test.js`, `test/actualites-images.test.js`, `test/apps-services.test.js`, `test/catalogue.test.js` |
| `integration/meteo` | Open-Meteo, Météo-France et repli Meteoalarm | `test/meteo.test.js`, `test/vigilance.test.js` |

## Réglages et administration

| Identifiant | Compétence | Tests Node |
|---|---|---|
| `reglage/auth` | Installation, compte, mots de passe, 2FA, secours, session et appareils de confiance | `test/installation-propre.test.js`, `test/auth2fa.test.js`, `test/mdp-requis.test.js`, `test/deconnexion-reglages.test.js`, `test/corrections-acces.test.js` |
| `reglage/journal` | Journal des visites, dates, filtres, pagination, informations et mentions légales | `test/journal-connexions.test.js`, `test/reglages-116.test.js` |
| `reglage/coffre` | Accès, appairage, coffre et import de flux go2rtc | `test/coffre.test.js`, `test/reglages.test.js`, `test/importer-flux-go2rtc.test.js` |
| `reglage/apps` | Liens, classement, recherche, installation et retrait, catalogue de sources et conteneurs | `test/apps-services.test.js`, `test/modules-natifs.test.js`, `test/catalogue-apps.test.js`, `test/boutique.test.js`, `test/recherche-97.test.js` |
| `reglage/accueil` | Édition, concurrence, pages, profils, dossiers, dock, bibliothèque, fonds, thème, accessibilité et préférences | `test/accueil.test.js`, `test/edition-78.test.js`, `test/corrections-disposition.test.js`, `test/personnaliser.test.js`, `test/fonds-galerie.test.js`, `test/accessibilite-96.test.js`, `test/centre-controle.test.js`, `test/reglages-ios-visiteur.test.js` |
| `reglage/notifications` | Centre, filtres, historique, préférences, Discord, échéances et bilans | `test/centre-notifications.test.js`, `test/notifications-precises.test.js`, `test/echeances.test.js`, `test/bilans-139.test.js`, `test/rapport-png.test.js` |

## Rôles et sécurité

| Identifiant | Compétence | Tests Node |
|---|---|---|
| `role/public` | Lecture seule, pilotes privés absents, projection filtrée | `test/roles.test.js`, `test/demarrage-roles.test.js`, `test/vitrine-http.test.js` |
| `role/prive` | Écoute administrative et ressources protégées | `test/roles.test.js`, `test/demarrage-roles.test.js`, `test/apps-sources-acces.test.js` |
| `role/unique` | Portail et administration dans le même conteneur, installation et session | `test/installation-propre.test.js`, `test/csp-cloudflare.test.js` |
| `role/tout` | Mode local historique et maintien de la vraie session pour les apps sensibles | `test/demarrage-roles.test.js`, `test/corrections-acces.test.js` |
| `role/frontiere` | Validation, hôtes, origines, CSRF, cookies, CSP, liens et fichiers protégés | `test/securite.test.js`, `test/csp-cloudflare.test.js`, `test/requete-invalide.test.js`, `test/fichiers-securite.test.js`, `test/apps-sources-acces.test.js`, `test/docker-proxy.test.js` |
