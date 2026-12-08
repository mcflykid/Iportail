# Décisions techniques

## Maison → Énergie

Le bilan ouvre l’onglet Énergie. Les consommations, la puissance, la facture et les appareils restent accessibles depuis une barre fixe. Une seule vue est affichée à la fois. La comparaison annuelle présente six mois par page et l’historique des coûts utilise un sélecteur de mois. La fenêtre reste en place. Si le grossissement du texte ou la hauteur disponible l’exige, le défilement se limite à la vue active.

Les courbes de charge et Tempo conservent un trait de 1,25 px quelle que soit leur largeur. Les traits sont interrompus quand un relevé manque. La position sur la courbe de charge correspond à la fin de l’intervalle fourni par Enedis.

Le bilan affiche le mois en cours, aujourd’hui et hier. La comparaison mensuelle utilise uniquement les numéros de jour relevés dans les deux mois. Le délai et la date de collecte du compteur sont affichés. Les graphiques indiquent leur période, leur unité et leur moyenne, conservent les zéros mesurés et signalent les relevés absents. Une lecture sous le graphique reste accessible au toucher et par le sélecteur au clavier.

Le bilan Tempo indique les dates couvertes et calcule l’écart sur les mêmes dates dans deux saisons consécutives. La vue HC / HP indique la couverture des mesures et ne répartit pas les jours sans courbe. Un sélecteur permet de lire la puissance à chaque heure relevée au clavier ou au toucher.

La vue Coûts présente les tarifs configurés dans Iportail. En l’absence de tarif Enedis, le prix du kWh saisi dans les réglages de Maison permet d’estimer l’énergie seule, hors abonnement. La répartition par appareil indique quand une estimation est incluse.

Les widgets HC / HP calculent les moyennes mensuelles par jour où les deux mesures sont connues, afin qu’un mois incomplet ne paraisse pas inférieur à un mois complet. L’historique Tempo compare la saison en cours à la même période de la saison précédente; les courbes de charge gardent leur unité kW et signalent le pic dans l’infobulle.

Iportail récupère les relevés Linky auprès de MyElectricalData une fois par jour à midi, heure de Paris, avec un rattrapage si nécessaire au démarrage. La collecte fonctionne même si aucune page du portail n’est ouverte. Les changements d’heure sont pris en compte. Les widgets consultent le cache partagé.

Le grand widget Résumé présente la consommation quotidienne et la période couverte par les barres. Dans Puissance, les valeurs de la courbe sont en kW et la pointe mesurée par le compteur est en kVA. Les repères suivent les coordonnées du tracé pour que l’heure et la puissance se lisent correctement. Dans Coût, chaque mois est centré sous sa barre, même quand l’historique ne contient que deux mois.

## Maison → Historique d’un appareil

La vue « Cet appareil » relit la frise privée de Maison par identifiant stable. Le journal conserve les événements des 14 derniers jours, jusqu’à 500 au total pour Maison. Le cycle de relevé et les ajouts purgent les événements plus anciens ou en surnombre. Les lignes créées avant l’ajout de l’identifiant restent dans la frise générale jusqu’à leur purge.

« Mesuré » indique un changement constaté entre deux relevés rapprochés. « Heure estimée » indique le premier état connu après un relevé absent ou un écart de plus de deux créneaux de supervision. L’heure affichée dans ce cas correspond à la reprise de l’observation. « Relevé absent » indique une transition vers un état inconnu ou indisponible.

## Retrait de l’atelier 3D et de ses widgets

Le catalogue Cloud n’a fourni aucune mesure vérifiable pour ces widgets. À la demande du propriétaire, le portail retire ces éléments. À la lecture d’une ancienne disposition, il conserve les autres éléments et leurs placements.

## Consultation des appareils

Dans Freebox, les rubriques et leurs pages donnent accès à tous les relevés en fonction de la place disponible dans la fenêtre. Dans Synology, chaque onglet (Aperçu, Système, Services, Réseau, Disques, Volumes) tient sur un seul écran, sans pagination, sur tablette et sur bureau. Les rubriques s’affichent ensemble, en listes groupées compactes réparties en colonnes, et les disques en cartes de tuiles ; sur téléphone, ou dans une fenêtre trop petite, le contenu défile plutôt que d’être rogné. La façade des baies n’est jamais paginée : DSM renvoie au plus 32 baies, une liste bornée, dessinée en grille plus dense au-delà de douze baies ; les huit baies d’un DS1813+ s’affichent toujours ensemble (1er décembre 2026, demande du propriétaire). La vue Mois du Calendrier réserve la hauteur restante à ses six semaines. Ces choix permettent de garder le contexte de navigation visible sur tablette. Le raccourci HP déjà placé ouvre la vue privée du périphérique réseau et réutilise la collecte IPP du portail.

## Résumé de l’Atelier 3D sur un écran

À la demande du propriétaire (1er décembre 2026), le résumé de l’Atelier 3D devient un tableau de bord inspiré de l’ancien atelier. Un bandeau d’impression reste en tête : fichier, état, progression, couches, durées, fin estimée et commandes. Dessous, trois zones occupent la largeur en paysage : caméra et historique récent, Kobra, ACE. En portrait, elles passent sur deux colonnes ; sur téléphone, sur une seule, et la page défile. Les colonnes suivent la largeur de la fenêtre, qui peut être réduite en mode Fenêtres. La provenance de chaque mesure reste lue par les lecteurs d’écran ; un bouton « Provenance » l’affiche pour tous. Un relevé ancien est signalé dans l’en-tête de sa carte. Seule la présentation change : routes, saisies de confirmation, verrou serveur et caméra sur geste restent identiques. Les autres rubriques gardent leur largeur jusqu’à leur propre reprise.

## Collecte HP DeskJet

Le serveur web de la DeskJet répond en veille alors que son service IPP peut expirer. La collecte utilise les documents HP LEDM sur la même machine déclarée dans la configuration. Les autres modèles gardent IPP. Les valeurs absentes restent inconnues et les identifiants des cartouches sont ignorés. Le lien du tableau de bord passe par une route privée fixe et ouvre un nouvel onglet.

## Infobulles des disques

Les widgets rognent leur contenu pour respecter leurs coins arrondis. Les infobulles de disques utilisent donc la couche supérieure du navigateur et une position bornée à la fenêtre. Elles sont retirées quand le widget disparaît, au défilement et à Échap. Un toucher peut garder le focus sans fermer immédiatement la bulle.

## Dernière courbe Linky

La plage annuelle de la passerelle peut répondre avec une courbe en retard même si la veille est publiée. Aux créneaux existants, la collecte demande la semaine récente sans le cache du fournisseur et fusionne ses points avec l’historique déjà enregistré. Le premier chargement peut compléter l’année sans empêcher le relevé récent. Aucune donnée du jour n’est inventée.

## Optimisation à résultat conservé

Les formateurs des horloges sont réutilisés par configuration dans un cache borné à 64 entrées. Les tableaux des équipements partagent leurs formateurs de nombres et de dates. Le rapport PNG calcule une seule fois le maximum de la série de charge au lieu de reparcourir cette série pour chaque point. Les comparaisons portent sur les textes des différents fuseaux et sur les octets du PNG.

## Premier rendu des widgets

À la demande du propriétaire (2 décembre 2026), toutes les sources de widgets suivent le même contrat de cache, généralisé depuis le correctif du DS1813+ (#456). Le dernier relevé connu est servi immédiatement, même expiré ; le renouvellement part en arrière-plan. Une seule collecte est en vol par source, partagée par tous les widgets qui lisent la même adresse. Le tout premier chargement est borné à dix secondes : au-delà, le widget reçoit une erreur bornée sans interrompre la collecte, dont le résultat servira au cycle suivant. Au-delà de dix minutes sans succès, la dernière valeur n’est plus servie : une panne durable donne 503, jamais un état périmé. La caméra et la sonde VPN de supervision gardent une collecte bloquante, car une image ou un état d’alerte doit rester frais.

Chaque réponse de widget indique l’âge du relevé servi, son cycle et l’échec éventuel de la dernière collecte (en-têtes `X-Releve-*`, #506). Le cycle retenu est le plus long entre celui de la source et le rythme d’actualisation du navigateur. Jusqu’à deux cycles, le relevé est frais. Au-delà, l’état devient « périmé » ; au-delà de trois cycles, il devient « inconnu » ; une collecte en échec est signalée tout de suite. Un état « ok » n’atteint donc jamais le widget au-delà de deux cycles, et les valeurs restent visibles mais atténuées. Le pied commun affiche uniquement la durée relative sur tous les formats. Les états dégradés gardent une icône distincte et un nom accessible relatif; si aucun horodatage exploitable n’existe, le pied affiche seulement « Indisponible ». Aucune date ou heure absolue n’est exposée par le pied.

Côté navigateur, les sources visibles démarrent toutes ensemble au premier passage de l’ordonnanceur ; le rendu d’un widget rapide n’attend pas une source lente. Une requête est bornée à douze secondes, puis réessayée au cycle suivant. Le rafraîchissement de 5 s demandé par le propriétaire est conservé, sans requête supplémentaire par widget : la cadence minimale de chaque source reste celle de `cadences-sources.js`.

Le cache de l’historique Tautulli, auparavant sans limite d’âge, suit désormais la borne commune de dix minutes. Le panneau Diagnostic attend le renouvellement déjà lancé et signale une source en échec, même lorsque sa dernière valeur vient d’être servie. Le banc `outils/banc/latence-widgets.mjs` mesure ce contrat avec des délais fictifs. Il ne remplace pas une mesure sur le matériel du propriétaire.

## Arrêt des collectes

À la fermeture d’une application, `fermer()` suspend les nouvelles collectes, attend celles déjà en vol, puis arrête la supervision et les modules ; le retour de la fonction garantit qu’aucune écriture ne survient ensuite. Le même ordre s’applique à l’arrêt du serveur. Une nouvelle application réactive les collectes partagées.

Les lectures de fond comptent dans le plafond AirVPN de douze lectures sur dix minutes. Une lecture expirée est servie immédiatement, puis son renouvellement reste soumis au même plafond ; le test attend ce renouvellement avant de compter, sans abaisser l’exigence.

## Applications et widgets associés

Chaque famille de widgets possède une icône d’application dans la bibliothèque. Les services externes conservent leur destination configurée. Les nouveaux écrans de consultation réutilisent les sources déjà collectées par le portail et restent des modules retirables. Les icônes d’app sont uniques dans les pages, dossiers et dock ; les widgets peuvent être répétés. La taille bornée du document et la validation des placements restent appliquées.

Les rubriques des apps de consultation remplacent leur contenu lors d’un changement de page. Le rendu conserve donc le focus sur la commande active ; à la dernière page, il choisit la commande de pagination encore disponible. Cette règle évite de faire recommencer la navigation au clavier après chaque activation.

Les dates numériques et ISO sont affichées en date et heure locales françaises. Les durées composées conservent leurs secondes ; les volumes utilisent les unités usuelles. Cette présentation agit uniquement sur le texte affiché, sans modifier les réponses des sources.

## Lisibilité des événements du Calendrier

Les titres d’événements des vues Jour, Semaine et Mois gardent une taille relative lisible sur tablette et téléphone. La vue Mois adapte déjà le nombre de titres visibles à la hauteur de chaque jour et conserve l’accès au détail complet. Ce mécanisme permet d’agrandir le texte tout en gardant les six semaines dans la fenêtre.

## Cibles HTTP invalides

Les deux écoutes traitent les erreurs de syntaxe de la cible HTTP à l’entrée du routeur. Une cible que le parseur d’URL refuse, par exemple `//`, reçoit une erreur 400 bornée. Les routes valides et les contrôles de session conservent leur traitement existant.

## Direction artistique commune (pilote Synology)

La référence est dans `docs/direction-artistique.md`. Synology sert de pilote : barre d’app, barre latérale, listes groupées, états avec « Réessayer ». La pagination des rubriques de Synology est abandonnée le 1er décembre 2026, à la demande du propriétaire : chaque onglet tient sur un écran (voir « Consultation des appareils »). L’extraction des composants `.ios-*` vers le socle attend la fusion de la refonte des Réglages.

## Une seule matière pour les widgets

Comme sur l’accueil d’un iPad, tous les widgets d’un écran ont la même matière : verre clair et texte foncé en thème clair, verre sombre et texte clair en thème sombre. Les cartes privées (conteneurs, imprimante, caméra, lumières) et Disques ne restent plus sombres en thème clair. La réduction de transparence et le contraste leur donnent le même aplat opaque qu’aux autres widgets. Le contenu garde son identité : ciel de Météo, affiches, cadran, accents de marque. En petit format, un widget de statistiques en échec affiche son message d’état.

## Gabarit des fenêtres

Toutes les fenêtres du socle passent en un volet au même seuil de 760 px utiles, comme une app iPad en espace réduit. Les commandes de fenêtre offrent une cible de 44 pt réels, prennent la matière des commandes du thème et restent visibles au toucher quand une fenêtre est agrandie. En mode Plein écran, elles restent masquées : on sort par le trait d’accueil. Une fenêtre posée a un rayon de 28 px et une ombre de premier plan. Les apps du socle partagent le trait d’accueil blanc cerclé, toujours visible.

## Accueil et Dock

Les widgets de l’accueil sont séparés de 20 px sur téléphone, tablette et paysage, soit 17 à 26 % d’une case, comme sur l’accueil d’un iPad. Le portrait à 14 lignes des grands écrans verticaux, réglé sur la hauteur, garde 12 px pour que ses cases restent lisibles. Le Dock a le rayon de Dock du socle et se pose à 8 px au-dessus de la zone sûre ; les pastilles de pages et la réserve des pages suivent cette zone. La recherche rapide est une feuille flottante, et le résultat choisi au clavier se distingue du focus par une teinte.

## App Store visible

L’App Store devient une app privée avec son icône. Il réutilise le catalogue de Réglages, ses routes et ses contrôles. En session privée, le Dock fixe l’App Store immédiatement avant Réglages, en plus des quatre places disponibles pour les apps ordinaires. La lecture d’une ancienne disposition retire son raccourci de page et l’ancien marqueur `appStorePropose`. Le Dock visiteur conserve Réglages. L’App Store disparaît lorsque son module est désactivé. Sur iPad et bureau, la fiche d’une app répartit ses informations en colonnes pour tenir sur un écran.

## Réglages : barre latérale

Réglages suit la grammaire de Réglages Système (conception : `docs/conception/2026-12-01-refonte-reglages-design.md`). La carte Administrateur, en tête, ouvre Compte et sécurité, où se trouve « Se déconnecter » ; l’interrupteur « Pages privées » la suit. Les rubriques forment quatre groupes : Système, Attention (Notifications, Activité), Sécurité (Journal) et Contenus (Apps, Conteneurs, Appareils et services). Conteneurs ne liste que des conteneurs Docker ou des services liés à un conteneur ; les appareils et les services sans conteneur sont dans Appareils et services (8 décembre 2026, signalement du propriétaire). Compte et sécurité n’a plus de ligne dans les groupes mais reste trouvable par la recherche. Chaque rubrique a un pictogramme unique ; les flèches haut et bas passent d’une rubrique à l’autre. La fenêtre Réglages visiteur garde sa carte avec « Se déconnecter » (1er décembre 2026, décision du propriétaire).

Les panneaux faits de listes groupées se répartissent sur deux colonnes dès que le panneau a 760 px utiles ; l’en-tête de niveau 1 est une bande compacte sur toute la largeur. Un réglage enregistré dans le navigateur porte la pastille « Cet appareil » ; un réglage imposé par le serveur porte « Géré par le serveur », avec sa raison en infobulle.

Accessibilité réunit Vision (taille et graisse du texte, transparence, contraste, étiquettes I/O), Zoom de l’écran et Mouvement ; Apparence réunit le mode (avec son programme automatique en retrait), le verre et le style des icônes. Les sous-pages d’une ligne (Texte, Animation, Verre, Programmation) disparaissent : leurs anciens liens ouvrent la rubrique qui contient le réglage. « Texte en gras » et « Réduire les animations » n’existent plus qu’une fois.

Général réunit sur un panneau le portail (nom, version, dernier enregistrement avec la révision de la disposition, inventaire en une ligne, stockage utilisé et disponible), la langue et la région (l’exemple de format tient en une phrase) et la réinitialisation. Les sous-pages Informations, Langue et région et Réinitialiser disparaissent : leurs anciens liens ouvrent le panneau Général, sur téléphone aussi. Mentions légales et Crédits restent des sous-pages de Général.

La carte de compte affiche « Compte et sécurité » sous « Administrateur », le pseudo en plus petit, comme « Compte Apple » dans Réglages Système : le propriétaire ne voyait pas où se trouvait Compte et sécurité (0.2.34). La page Compte et sécurité reste courte et tient sur un écran ; le mot de passe et le coffre ont chacun leur sous-page. Le coffre demande son propre « Mot de passe actuel », avec les mêmes appels serveur.

## Contrôle de publication

`outils/verifier-publication.mjs` signale le plan du réseau réel, passerelle comprise, dans tous les fichiers suivis, tests compris. Les dossiers `test/` et `modules/<id>/tests/` n’admettent que des plans privés fictifs listés dans l’outil (10.0.0.x, 10.20.30.x, 10.99.x.x, 192.168.1.x, 192.168.10.x, 192.168.42.x et 192.168.99.x), car le code Freebox, les filtres de destination et l’Atelier n’acceptent ou ne refusent que des IPv4 privées. Un nouveau plan s’ajoute à cette liste après vérification. Ailleurs, toute adresse privée reste signalée. Quand le code accepte n’importe quelle adresse, les tests utilisent les plages de documentation (192.0.2.x, 198.51.100.x, 203.0.113.x, 2001:db8::/32) et des MAC administrées localement. Une valeur de remplacement ne reprend pas le dernier octet d’une adresse réelle.

Un courriel n’est pas signalé lorsque son domaine est réservé par les RFC 2606 et 6761 (`.test`, `.example`, `.invalid`, `.localhost`, `example.com`, `example.net`, `example.org`) : aucune boîte réelle ne peut y exister. Les textes de licence tiers (`licences/*.txt`, `LICENSE`, `NOTICE`, `COPYING`) sont recopiés à l’identique, y compris le contact de l’auteur dans l’avis de copyright exigé par leur licence. Le test `test/verifier-publication.test.js` exige zéro constat sur le dépôt : la suite Node bloque désormais toute nouvelle donnée signalée, au lieu de la découvrir au moment de la publication.

## AirVPN : session suivie

Aucun nom d’appareil n’est codé en dur. Par défaut, la fenêtre suit la session AirVPN de la connexion Gluetun, reconnue à son IP de sortie. Si cette IP est inconnue, elle suit la première session du compte ; si elle est connue et qu’aucune session ne la porte, aucune session n’est suivie. Plusieurs sessions sur la même IP de sortie restent ambiguës et aucune n’est désignée. Le réglage « Appareil suivi », vide par défaut, épingle un appareil précis ; il n’a alors pas de repli.

## Recettes navigateur

Une recette navigateur ne passe jamais pour réussie sans navigateur. `outils/navigateur.mjs` centralise la détection : `CHROMIUM_BIN` (ou un Chromium trouvé sur le poste) et `PLAYWRIGHT_MODULE`. Sans le navigateur dont elle a besoin, une recette échoue (sortie 1) avec un message clair. Seule la variable explicite `RECETTE_SANS_NAVIGATEUR=1` la saute : elle affiche « IGNORÉE » et sort avec le code 77, distinct de la réussite (0) et jamais nul. Les tests de rendu de `npm test` sont, eux, marqués ignorés dans le compte rendu quand Chromium manque. Avec `IPORTAIL_EXIGER_NAVIGATEUR=1`, toute absence devient un échec, le saut explicite est refusé, et les bancs lancés d’ordinaire sur demande (`AVEC_CHROMIUM=1`) tournent aussi.

La suite de version exige le navigateur : `npm run test:version` (c’est-à-dire `npm test` avec Chromium obligatoire), avec `CHROMIUM_BIN`, par la file lourde et `--test-concurrency=4` au plus. Le workflow `.github/workflows/release.yml` l’exige aussi. `npm run recettes:version` (toutes les recettes, navigateur obligatoire) reste disponible ; elle deviendra une exigence de version quand les recettes en échec sur `main`, listées dans l’issue d’audit, seront toutes réparées. `npm run recettes` lance les recettes une par une, donc un seul navigateur à la fois, et termine par le compte des recettes réussies, ignorées et en échec. Les trois générateurs de pages à ouvrir dans Safari (`accueil-98-navigateur`, `fichiers-rendu`, `maison-reglages-navigateur`) n’ouvrent aucun navigateur et restent hors de ce compte.

Le mode processus unique de Chromium bloque `Emulation.setDeviceMetricsOverride` dès que `Runtime` est actif (10 échecs sur 10 avec Chromium 1255, aucun sans). Il ne s’active plus que par `CHROMIUM_PROCESSUS_UNIQUE=1`, pour un bac à sable qui interdit les processus enfants.
