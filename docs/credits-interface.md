# Crédits et références d’interface

Ces références documentent les idées étudiées pour Iportail. Les adaptations ci-dessous sont des pistes à prototyper avec les composants du portail. Cette liste crédite les exemples consultés. Les notices des composants distribués se trouvent dans [licences](../licences/).

## Animations Motion

| Exemple et auteur | Adaptation envisagée dans Iportail |
| --- | --- |
| [iOS Notifications stack](https://motion.dev/examples/react-notifications-stack) · BKMN | Donner une vraie transition à la pile existante de Notifications. À l’ouverture, la carte de tête garde sa place pendant que les autres se déplient. À la fermeture, elle redevient le point de retour. Garder le compteur de non-lus et le bouton de groupe utilisables. |
| [Swipe actions](https://motion.dev/examples/react-swipe-actions) · BKMN | Dans Actualités, révéler progressivement les actions existantes d’une ligne, par exemple Favori ou Marquer comme lu. Garder une commande accessible au clavier. Le geste révèle l’action et l’activation explicite l’exécute. |
| [AnimateView: App Store](https://motion.dev/examples/react-animate-view-app-store) · Matt Perry | Faire passer l’image et le titre de la carte au détail dans Actualités, puis revenir à la carte d’origine. Appliquer le même principe au catalogue si la fiche et sa carte partagent une identité stable. |
| [iOS App Store: Layout animation](https://motion.dev/examples/js-app-store-layout) · Matt Perry | Référence JavaScript pour l’ouverture d’une carte vers un détail et le mouvement inverse à la fermeture. Le repère commun suit la carte, l’image et le titre. |
| [iOS App Store](https://motion.dev/examples/react-app-store) · Matt Perry | Étudier le rythme d’ouverture et de fermeture d’une fiche du catalogue. Rattacher la transition au même bouton, y compris après filtrage. |
| [iOS slider](https://motion.dev/examples/js-ios-slider) · Matt Perry | Sur un curseur existant, afficher la progression pendant le geste et la valeur exacte pendant le réglage. Garder le contrôle natif au clavier. |
| [Carousel: iOS exposure slider](https://motion.dev/examples/react-carousel-ios-exposure-slider) · Matt Perry | Marquer clairement la valeur sélectionnée sur un contrôle qui possède déjà des crans. |
| [Color picker](https://motion.dev/examples/react-color-picker) · Matt Perry | Donner immédiatement un aperçu de la valeur proposée lorsque l’utilisateur règle une couleur. |
| [iOS App Folder](https://motion.dev/examples/react-ios-app-folder) · Yenis Lebzar | Prendre le groupe compact comme point de départ d’un dépliage vers ses raccourcis si un tel groupe est ajouté à l’accueil. |
| [iOS pointer animation](https://motion.dev/examples/react-ios-pointer) · Matt Perry | Référence pour le retour visuel au survol. La lisibilité de l’état et le focus visible restent prioritaires. |

Le premier pilote d’animation s’appuie sur le retour d’Actualités suivi dans [#101](https://github.com/mcflykid/Iportail/issues/101). Vérifier d’abord la restauration du filtre, de la position de défilement et du focus. Ensuite, vérifier que l’ouverture et le retour gardent un repère visuel commun, avec une navigation immédiate lorsque les mouvements sont réduits ou que la transition n’est pas disponible. Rejouer sur téléphone, tablette et bureau, en clair et sombre, sous Chromium et WebKit. Sur les fenêtres, comparer les modes Plein écran et Fenêtres.

## Courbes et ressorts

[React Spring](https://www.react-spring.dev/) documente les animations à ressort pour React. Le principe à comparer dans Iportail est la continuité d’un mouvement lorsqu’on change de direction, notamment pour le balayage et la fermeture avant la fin d’une ouverture.

La variante CSS proposée pour les essais utilise `cubic-bezier(0.32, 0.72, 0, 1)` sur `450 ms`. La comparer à l’ouverture actuelle depuis une icône (`280 ms`, `cubic-bezier(.2, .75, .25, 1)`). Pour le retour tactile, tester séparément `scale(0.92)` sur une icône. Garder la réponse à l’appui courte et réserver la transition plus longue au passage entre deux vues. Vérifier le retour inverse et l’activation rapide répétée. En mouvements réduits, conserver l’état visuel et passer directement à la vue finale.

Cette courbe est une proposition à tester. La [documentation Apple sur les courbes personnalisées](https://developer.apple.com/documentation/swiftui/animation/timingcurve(_:_:_:_:duration:)) décrit les points de contrôle d’une courbe, sans identifier celle-ci comme courbe par défaut d’iOS.

## Composants et démonstrations

| Référence | Ce qu’on en retient |
| --- | --- |
| [Bento Grid](https://magicui.design/docs/components/bento-grid) · Magic UI | Comparer les tuiles de dimensions différentes pour les tableaux de bord et les états de chargement des vues à cartes. |
| [App Layout](https://framework7.io/docs/app-layout.html) · Framework7 | Comparer la structure générale de l’app et le passage d’une colonne à plusieurs volets. |
| [UI Components](https://ionicframework.com/docs/components) · Ionic | Comparer les volets, listes, barres d’outils et états compacts. |
| [TailwindFlex](https://tailwindflex.com/) | Explorer les compositions de listes et de panneaux, à adapter au canevas Iportail. |
| [Application UI](https://flowbite.com/application-ui/demo/) · Flowbite | Comparer la hiérarchie des interfaces de gestion, les états sélectionnés et les panneaux de détail. |
| [Project Management](https://flowbite.com/application-ui/demo/homepages/project-management/) · Flowbite | Piste pour une vue de suivi avec aperçu puis détail. Démonstration à vérifier. |
| [E-commerce](https://flowbite.com/application-ui/demo/homepages/e-commerce/) · Flowbite | Piste pour comparer la composition des blocs de la Boutique et leur hiérarchie. Démonstration à vérifier. |
| [Framework7](https://framework7.io/) | Listes groupées, commandes secondaires dans des panneaux et organisation des réglages. |
| [Konsta UI](https://konstaui.com/) | Hiérarchie des libellés, état actif des contrôles segmentés et lisibilité en clair et sombre. |
| [iPhone Simulator](https://github.com/chhavi-garg/iphone-simulator) · chhavi-garg | Comparer les espacements et la présentation des panneaux. |
| [iPhone 12 Clone](https://github.com/withaarzoo/iPhone-12-Clone) · withaarzoo | Observer la disposition des commandes dans un format de téléphone. |
| [iOS 26 Web Clone](https://blink.new/p/ios-26-clone-r94mxsvt) · Blink | Référence visuelle pour la transparence et la hiérarchie. |
| [Safari-Proxy-WebClone](https://github.com/rmellis/Safari-Proxy-WebClone) · rmellis | Restauration du contexte au retour dans une vue et réessai dans la vue qui a échoué. |

## Composants 21st.dev

Les démos servent à comparer les interactions avec celles d’Iportail. Les fiches 21st.dev consultées présentent principalement des composants React avec Tailwind. Avant toute reprise de code, relever la licence du composant précis, de ses ressources et de ses dépendances.

| Référence et auteur | Adaptation envisagée dans Iportail |
| --- | --- |
| [macOS Dock](https://21st.dev/@dhmnpunit/components/mac-os-dock) · dhmnpunit | Pour [#706](https://github.com/mcflykid/Iportail/issues/706), comparer l’amplitude du grossissement et sa décroissance sur les icônes voisines. |
| [Floating Dock Navigation](https://21st.dev/@erikvalencia1/components/floating-dock-navigation) · erikvalencia1 | Comparer la disposition de la barre flottante et ses cibles sur écran étroit. |
| [Dock](https://21st.dev/@anurag-mishra22/components/dock-two) · anurag-mishra22 | Comparer le mouvement à l’entrée et à la sortie du pointeur dans le Dock existant. |
| [Dynamic Action](https://21st.dev/@ln-dev7/components/dynamic-action) · ln-dev7 | Étudier une barre d’actions qui suit la sélection dans Fichiers ou le contexte dans Actualités. |
| [Apple Color Picker](https://21st.dev/@pulseawan/components/apple-color-picker) · pulseawan | Comparer grille de couleurs, spectre, curseurs et couleurs récentes pour Personnaliser. |
| [Badge Delta](https://21st.dev/@serafimcloud/components/badge-delta/solid) · serafimcloud | Pour les variations de consommation, associer la direction à une valeur signée et à un libellé. |
| [Status Dot](https://21st.dev/@edwinvakayil/components/status-dot) · edwinvakayil | Étudier les pastilles de service. Réserver l’animation à une opération en cours et associer la couleur à un état lisible. |
| [Dashboard with Collapsible Sidebar](https://21st.dev/@uniquesonu/components/dashboard-with-collapsible-sidebar) · uniquesonu | Comparer une colonne de navigation repliable pour Fichiers et Réglages en mode Fenêtres. |
| [Animated Sidebar](https://21st.dev/@sarmaasis/components/animated-sidebar) · sarmaasis | Étudier le passage entre libellés et icônes avec des noms accessibles lorsque la barre est repliée. |
| [App Dashboard Shell](https://21st.dev/@isaiahbjork/components/app-dashboard-shell) · isaiahbjork | Référence à confirmer pour comparer l’organisation de la navigation et du contenu. |
| [Range Calendar with Presets](https://21st.dev/@originui/components/calendar/range-calendar-with-presets) · Origin UI | Pour les historiques, comparer les périodes prédéfinies et la sélection explicite d’une plage. |
| [Sidebar Dashboard Skeleton](https://21st.dev/@cnippet-dev/components/v-skeleton-8) · cnippet-dev | Pour la galerie et le chargement des widgets, conserver le gabarit final pendant la première collecte. |
| [Numbers Stats Grid](https://21st.dev/@shadcnui-blocks/components/stats-06) · shadcnui-blocks | Comparer la hiérarchie des valeurs, des unités et des libellés entre cartes de supervision. |
| [Command Palette](https://21st.dev/@vovalopuh13/components/command-palette) · vovalopuh13 | Comparer les résultats groupés et la navigation clavier dans la recherche existante du portail. |

## Menus, notifications et contrôles

| Référence et auteur | Adaptation envisagée dans Iportail |
| --- | --- |
| [iOS-style Context Menu](https://codepen.io/AnalyzePlatypus/pen/dyWjYpb) · AnalyzePlatypus | Comparer l’ouverture du menu contextuel et la relation visuelle avec la carte ou l’icône d’origine. |
| [iOS Notification Fold Toggle](https://codepen.io/alphardex/pen/vYGJzXY) · alphardex | Pour [#699](https://github.com/mcflykid/Iportail/issues/699), comparer le dépliage de la pile et son mouvement inverse. |
| [Pure CSS iOS Toggle Button](https://codepen.io/alvarotrigo/pen/gOXZxNZ) · alvarotrigo | Comparer le déplacement du curseur et la lisibilité des états dans les interrupteurs de Réglages. |
| [Bouton CSS moody-bobcat-52](https://uiverse.io/Santosh-DJ/moody-bobcat-52) · Santosh-DJ | Référence CSS pour comparer le retour visuel d’un bouton. |
| [Bouton CSS curly-shrimp-52](https://uiverse.io/zanina-yassine/curly-shrimp-52) · zanina-yassine | Référence CSS pour comparer les états de survol et d’activation. |

## Démonstrations CodePen

La [documentation de CodePen](https://blog.codepen.io/documentation/licensing/) indique que les Pens publics sont proposés sous licence MIT. Avant d’intégrer un extrait, relever la notice de l’export et vérifier les droits des médias et dépendances externes de la démo. Les liens dont le contenu ou la visibilité reste à vérifier sont des références de travail locales.

| Démonstration | Apport envisagé ou état de la lecture |
| --- | --- |
| [Range slider with an iOS control center style](https://codepen.io/bilelz/details/XWXNMmG) · bilelz | Le [code du curseur](https://codepen.io/bilelz/pen/XWXNMmG) conserve un `input[type="range"]` et affiche sa valeur en pourcentage. Candidat pour comparer le comportement du curseur natif d’Iportail avec la référence Motion. |
| [iOS Liquid Glass](https://codepen.io/Sachin-Kizhakkepurath/details/VYPpWvB) · Sachin Kizhakkepurath | Le titre annonce une réfraction CSS et SVG. Comparer à l’apparence translucide existante sur une seule surface, après lecture du code et vérification du contraste et du réglage de transparence réduite. |
| [CSS Interactive iPhone 12 iOS 14](https://codepen.io/JorgeAguilar/pen/MWeXVZg) · Jorge Aguilar | Référence visuelle pour les états de présentation d’un panneau compact et de son contenu. |
| [iPhone 14 Pro Dynamic Island](https://codepen.io/deepak_kharah/pen/MWGpBdM) · deepak_kharah | Étudier le passage d’un indicateur compact à un détail. Dans Iportail, le déclencheur doit rester une commande explicite utilisable au clavier et au toucher. |
| [Pure CSS Glassmorphism Liquid Glass UI kit](https://codepen.io/artalytics/pen/qERagQM) · artalytics | Jetons de thème, repli CSS et mouvements réduits. Éditeurs HTML, CSS et JavaScript visibles. |
| [iOS 18 Lock Screen & Dynamic Island](https://codepen.io/editor/sandrotonal/pen/019fd172-9d70-7864-9fa9-2bc777f4b035) · sandrotonal | Référence de présentation compacte pour l’écran verrouillé. |
| [iOS 18 Glassmorphic Control Center UI](https://codepen.io/editor/sandrotonal/pen/019fcef5-8f8b-78f5-a695-b676be7fceeb) · sandrotonal | Référence pour les groupes de commandes et la transparence. |
| [iOS 18 Interactive Dynamic Island & Live Activities](https://codepen.io/editor/sandrotonal/pen/019fcf07-7075-7b8f-b6c7-8f09e4bfc5e9) · sandrotonal | Référence pour l’indicateur d’activité dépliable. |
| [Apple Home iOS 18 Control Center](https://codepen.io/editor/sandrotonal/pen/019fceda-45d7-73f6-88e6-0c39bb0c5cda) · sandrotonal | Référence de densité et de regroupement pour Maison. |
| [JavaScript iPhone Calculator](https://codepen.io/yasinroshani/pen/QorXgv) · yasinroshani | Référence pour les états d’appui et la disposition d’un pavé tactile. |

### Dock, appui tactile et transitions

Les deux références prioritaires du Dock sont Liquid Glass Dock pour l’apparence de la surface et macOS Dock Menu pour le grossissement des icônes voisines. Le pilote compare ces deux effets séparément sur le Dock existant. Vérifier le pointage précis, l’appui tactile, le clavier, les pastilles, le Dock masqué et l’option qui coupe le zoom.

| Démonstration | Apport envisagé |
| --- | --- |
| [Liquid Glass Dock](https://codepen.io/editor/FGAMER768/pen/019edf40-b30e-7f52-8167-aef972081b6d) · FGAMER768 | Référence prioritaire pour la surface du Dock. Comparer le rendu à la surface actuelle et vérifier la transparence réduite. |
| [macOS Dock Menu (Animation)](https://codepen.io/noirsociety/pen/eYbYoey) · noirsociety | Référence prioritaire pour le grossissement de l’icône pointée et des icônes voisines. Le JavaScript de la démo applique des échelles et des marges selon la proximité. Vérifier que les cibles restent stables. |
| [Liquid Glass Tactile Switch](https://codepen.io/editor/FGAMER768/pen/019edf4c-f884-7fdb-aac4-aa9e0dda5bb6) · FGAMER768 | Étudier le retour visuel d’un appui sur un interrupteur existant, avec états lisibles au clavier et au toucher. |
| [Apple Dock Navigation Bar](https://codepen.io/osmosupply/pen/BaXPYNQ) · Osmo | Comparer le grossissement et l’espacement des icônes pendant le mouvement du pointeur. |
| [Creating the iOS Icon Jiggle / Wobble Effect in CSS](https://codepen.io/AtomicForce/pen/AoPrMY) · AtomicForce | Référence pour signaler le mode édition de l’accueil. Garder un indicateur statique en mouvements réduits. |
| [iOS Icons Shake Effect](https://codepen.io/p3rcypj/pen/BaeBWLO) · p3rcypj | Comparer un second mouvement d’édition, limité aux éléments modifiables. |
| [Apple App Store Cards Style](https://codepen.io/rprol/details/eYbORgB) · rprol | Référence de présentation pour les cartes et leurs détails dans le catalogue. |
| [iOS App Store Card Animation](https://codepen.io/darkfly11/pen/BaWKQGJ) · darkfly11 | Comparer le mouvement d’ouverture et sa réversibilité pour [#698](https://github.com/mcflykid/Iportail/issues/698). |
| [Apple Store cards animation in HTML - CSS - JS](https://codepen.io/danieledesantis/pen/qBdoXdZ) · Daniele De Santis | Autre piste pour la continuité carte et détail sans changer de pile technique. |
| [iOS 14 Homescreen (SCSS)](https://codepen.io/kaiquezimerer/pen/eYEQeMJ) · kaiquezimerer | Référence de rythme et d’espacement pour une grille de raccourcis. |
| [iOS 14 widgets](https://codepen.io/Markshall/pen/rNOgYPN) · Markshall | Référence visuelle pour la lisibilité et la hiérarchie des petits widgets. |

### Pages de widgets et structure des apps

| Exemple | Apport envisagé |
| --- | --- |
| [iOS Widget Scroll](https://codepen.io/andrenevesgomes/pen/EaPbYJq) · andrenevesgomes | Priorité pour l’Accueil. Comparer le geste horizontal et la synchronisation des points au défilement natif par page déjà en place dans Iportail. Garder l’accès direct aux pages. |
| [Working iOS Clock App](https://codepen.io/kylelavery88/pen/xwNRdp) · Kyle Lavery | Comparer la lisibilité du cadran et de ses aiguilles aux formats Horloge actuels. |
| [iOS 18 Native Settings Menu UI & Spring Toggles](https://codepen.io/editor/sandrotonal/pen/019fcf02-0faa-7ab6-9df5-0dea921c048f) · sandrotonal | Comparer la densité des listes de Réglages, leurs états et le retour visuel des interrupteurs existants. |
| [Liquid Glass Slider](https://codepen.io/editor/FGAMER768/pen/019edf16-aae2-7d2a-b849-c6243eae8ca7) · FGAMER768 | Variante de rendu pour le remplissage et l’appui du curseur de [#701](https://github.com/mcflykid/Iportail/issues/701). |
| [iOS Skeleton List Loader](https://codepen.io/craftcodestudio/pen/RNRWEoq) · Craft & Code Studio | Comparer un aperçu de chargement à dimensions stables pour le premier chargement d’une liste dépourvue de données. Le mouvement reste facultatif. |
| [iOS System Design Roadmap (Lite)](https://codepen.io/g1joshi/pen/LEZGNzo) · g1joshi | Inventaire visuel à utiliser lors de la comparaison des composants communs. |
| [iOS Segmented Control](https://codepen.io/craftcodestudio/pen/emzpbXe) · Craft & Code Studio | Comparer le repère du segment actif et sa transition aux commandes de Calendrier et du catalogue. |
| [iOS Toggle Switch](https://codepen.io/craftcodestudio/pen/EayVGGE) · Craft & Code Studio | Étudier le retour visuel de l’interrupteur avec le contrôle natif, son libellé et son état accessibles. |

| Brique | Base Iportail | Comparaison ciblée |
| --- | --- | --- |
| Listes groupées | Réglages et les listes du [guide d’interface](direction-artistique.md). | Comparer l’espacement, la lisibilité des séparateurs et le retour visuel sur un réglage existant. |
| Onglets inférieurs | Barre latérale en largeur et contrôles segmentés en compact. Le Dock ouvre les apps. | Tester une barre basse sur une app compacte avec quelques rubriques si le gain de navigation est vérifiable. |
| Feuilles basses | Feuilles et dialogues du portail, dont Calendrier. | Comparer le geste et la poignée sur une feuille existante, avec une commande de fermeture accessible et le retour au déclencheur. |
| Grand titre rétractable | La barre commune utilise un titre centré et les jetons comprennent un grand titre de 32 px. | Faire un essai sur une vue réellement défilante et vérifier qu’un seul titre accessible identifie la vue. |

Les deux démos sandrotonal déjà créditées, Glassmorphic Control Center et Apple Home Control Center, restent les références pour comparer les panneaux de commandes et Maison.

### Icônes, Calendrier et lecteur musical

| Exemple | Apport envisagé |
| --- | --- |
| [iOS 26 Concept 2](https://codepen.io/k3ch0o/pen/QwbQbPB) · k3ch0o | Prioritaire pour les icônes. La démo déplace une loupe en fonction du pointeur. Tester un effet optique sur une seule icône Iportail, sans déplacement de la cible ni changement de son libellé. |
| [iOS 14 Calendar & Clock](https://codepen.io/tt512/pen/powvLMR) · tt512 | Prioritaire pour comparer le cadran et le calendrier aux apps et widgets existants. Préserver la lisibilité de l’heure, de la date, de la sélection et des fuseaux. |
| [Simple Music App UI Design](https://codepen.io/TurkAysenur/pen/povVmwO) · Aysenur Turk | Référence pour un lecteur de bibliothèque musicale Plex. La démo montre la présentation et une commande audio locale. La navigation dans Plex et la lecture autorisée relèvent d’un pilote séparé. |
| [Apple News+ Hero Article](https://codepen.io/caseysinclair/pen/oNVjYyM) · caseysinclair | En-tête d’article et continuité de l’image, à comparer avec [#698](https://github.com/mcflykid/Iportail/issues/698). |
| [Apple Weather App Recreation](https://codepen.io/krautgti/pen/xxNWOjv) · krautgti | Hiérarchie de la météo actuelle, des prévisions et des détails. |
| [IOS Styling Attempt](https://codepen.io/mealeyst/pen/wBKxPPX) · mealeyst | Référence visuelle pour la cohérence des surfaces et des espacements. |
| [iOS Like Expanding Icons](https://codepen.io/mullojo-the-bashful/pen/rNoOXBN) · mullojo-the-bashful | Étudier le passage d’une icône à un panneau et le retour à l’icône d’origine. |
| [My Favourites Homepage](https://codepen.io/Thomasbrockmans/pen/VwEpMLm) · Thomas Brockmans | Densité et repérage des raccourcis sur l’Accueil. |
| [Slot Machine Date Picker](https://codepen.io/equinusocio/pen/RwBRXzX) · equinusocio | Comparer un sélecteur déroulant à une commande de date existante si le gain au toucher est vérifiable. |
| [Apple iOS Text Message Notifications](https://codepen.io/codepenicillin/pen/bGKyezb) · codepenicillin | Présentation compacte et arrivée des notifications, à rapprocher de [#699](https://github.com/mcflykid/Iportail/issues/699). |
| [Loading animation bar](https://codepen.io/norbertburlik/pen/JjvOXEX) · norbertburlik | Référence d’indicateur de chargement lorsque l’attente est perceptible. |
| [Toggle Switch CSS iOS](https://codepen.io/sabin42/pen/qBorYQZ) · sabin42 | Retour visuel des interrupteurs existants. |
| [025 iOS Icons](https://codepen.io/emacampa/pen/PoOLRjw) · emacampa | Comparer la lisibilité des pictogrammes aux petites tailles. |
| [iPadOS 13.4 Cursor](https://codepen.io/cezzre/pen/poJxLEM) · cezzre | Référence de retour au survol, avec vérification distincte au toucher et au clavier. |
| [Apple Homepage ScrollTrigger](https://codepen.io/braydoncoyer/pen/rNxwgjq) · Braydon Coyer | Référence de transition liée au défilement pour un en-tête éditorial. |
| [Apple IOS Type Hover Animation](https://codepen.io/icodeayush/pen/qBRQqEP) · icodeayush | Comparer la réponse au survol et l’appui sur une tuile. |
| [Custom context menu](https://codepen.io/gas-prod/pen/jOyJRgz) · gas-prod | Comparer le placement du menu contextuel existant près des bords et la fermeture par Échap. |
| [iOS Parallax Hero, Pen YzzQMpG](https://codepen.io/Everybodyknows/pen/YzzQMpG) · Everybodyknows | Référence CSS pour un en-tête d’article, avec mouvement réduit. |
| [Full Parallax for iOS, Pen abbyLOZ](https://codepen.io/Everybodyknows/pen/abbyLOZ) · Everybodyknows | Variante de défilement à comparer avec un en-tête mobile statique. |

### Gabarit tablette et composition des widgets

| Exemple | Apport envisagé |
| --- | --- |
| [Liquid Glass with ripple water effect](https://codepen.io/editor/kam_UIX/pen/01a1f4ef-5d36-71a4-bd4b-4038e87521b4) · kam_UIX | Tester l’ondulation sur une seule surface dans le comparatif de [#702](https://github.com/mcflykid/Iportail/issues/702). Vérifier que la valeur et le libellé restent lisibles pendant l’effet. |
| [Apple Glass for HTML elements](https://codepen.io/editor/kam_UIX/pen/01a1f4b9-35a5-7379-bd28-3789a1576c1b) · kam_UIX | Seconde référence pour le traitement de surface et son repli en transparence réduite. |
| [Apple-Style Glassmorphism Sidebar](https://codepen.io/blahhhuuei/pen/KwpQVGW) · blahhhuuei | Comparer la séparation visuelle de la barre latérale et du contenu de Synology sur tablette. |
| [Apple Dash Liquid Glass](https://codepen.io/k3ch0o/pen/qEdMJQP) · k3ch0o | Observer la hiérarchie des régions d’un tableau de bord et la lisibilité des cartes sur fond translucide. |
| [Login Glassmorphism](https://codepen.io/k3ch0o/pen/XJJKGzw) · k3ch0o | Référence visuelle pour la lisibilité d’un formulaire en clair et sombre. |
| [GLASS OS — Interactive Glassmorphism Components](https://codepen.io/Chathura-Jayasanka/pen/MYJOONN) · Chathura Jayasanka | Comparer la cohérence des cartes, des commandes et des thèmes sur une même grille. |
| [DoorDash Widgets](https://codepen.io/jkantner/pen/XWwQyWz) · Jon Kantner | Comparer ce qui reste lisible et actionnable lorsque le même usage est décliné en plusieurs tailles de widget. |

Le gabarit proposé par le propriétaire combine une barre latérale fixe et une grille de contenu défilante. Iportail prévoit déjà une barre latérale sur écran large et une navigation compacte sur écran étroit. Prendre Synology comme point de comparaison pour la structure d’une app et garder l’Accueil comme référence pour la grille de widgets. Comparer les résultats en portrait et paysage, en clair et sombre, et avec la transparence réduite. Les rubriques et les cartes interactives utilisent les commandes natives du portail et restent accessibles au clavier.

Pour le chantier des petites cartes, comparer CPU, RAM, LAN et DOCKER avec les mêmes données fictives. Vérifier la lisibilité du titre, de la valeur et de l’unité, la place de l’historique court lorsque la source le fournit, et les états de chargement, de donnée ancienne et d’indisponibilité. Le [tag iOS sur CodePen](https://codepen.io/tag/ios) sert de point de recherche pour les autres démos iPadOS.

### Fichiers en trois volets

Le gabarit proposé combine navigation, liste et détail. En fenêtre large, comparer les trois volets disponibles simultanément. En fenêtre étroite, comparer la liste seule puis l’ouverture du détail avec retour nommé. Utiliser la largeur de la fenêtre pour décider quels volets afficher et préserver le dossier, la sélection et le focus pendant le redimensionnement. La grille Bento s’applique aux vues à cartes et au tableau de bord.

### Gabarit de widgets et pile manuelle

Exemple HTML, CSS et JavaScript transmis par le propriétaire. Il illustre trois proportions de base, des cartes à coins arrondis et une pile à indicateurs verticaux. Les données de calendrier, de météo et de disponibilité de la maquette sont fictives. Les idées de packs et de Smart Stack citées sans URL de Pen restent des pistes de recherche.

Iportail propose déjà les formats **2 × 2**, **4 × 2** et **4 × 4**, ainsi que les variantes **2 × 4**, **4 × 6** et **6 × 4**. Le [canevas des widgets](canevas-apps-widgets.html) documente ces tailles. Le composant `fabriquerPile` fournit déjà des boutons étiquetés, des flèches clavier, le balayage vertical, la molette, l’exclusion des cartes inactives du focus et une rotation facultative. Le rayon de la pile existante est déjà de 22 px.

Utiliser l’exemple comme témoin d’apparence. Comparer **la lisibilité du point actif, l’espace occupé par les points et la continuité du changement de carte** sur une pile existante. Avec trois cartes fictives, vérifier le passage par toucher, points et clavier, le maintien du focus, le respect des mouvements réduits et la distinction entre balayage vertical de la pile et balayage horizontal de l’Accueil suivi dans [#707](https://github.com/mcflykid/Iportail/issues/707). Conserver la grille responsive et les données provenant des sources réelles ou de fixtures identifiées.

## Robustesse des flux Actualités

Le respect de `Retry-After` (429, 503), le signalement d’un flux disparu (410), le suivi d’un déplacement permanent (301, 308), le décodage des encodages hérités et la lecture de RSS 0.9x et 1.0 (RDF) s’inspirent du comportement de [FreshRSS](https://github.com/FreshRSS/FreshRSS) (AGPL-3.0) et de la bibliothèque SimplePie qu’il embarque (BSD-3-Clause). Le code d’Iportail est écrit pour son propre transport sécurisé : aucune ligne n’est recopiée, donc aucun fichier amont n’est joint à `licences/`. Suivi : [#754](https://github.com/mcflykid/Iportail/issues/754).

## Article complet dans Actualités

L’option « Récupérer l’article complet » par source, le repli sur le contenu du flux quand la page ne peut pas être lue et la pause d’un site qui répond 429 ou 503 reprennent la démarche de [FreshRSS](https://github.com/FreshRSS/FreshRSS) (AGPL-3.0, `getContentByParsing` et `loadCompleteContent`). Le choix du bloc principal d’une page (poids des classes et identifiants, densité de liens, score des paragraphes) suit les heuristiques publiées de [Readability](https://github.com/mozilla/readability) (Mozilla, Apache-2.0). Le code d’Iportail est écrit pour son propre transport sécurisé et son analyseur borné : aucune ligne n’est recopiée, donc aucun fichier amont n’est joint à `licences/`. Suivi : [#872](https://github.com/mcflykid/Iportail/issues/872).
