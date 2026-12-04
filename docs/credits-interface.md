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
| [Framework7](https://framework7.io/) | Listes groupées, commandes secondaires dans des panneaux et organisation des réglages. |
| [Konsta UI](https://konstaui.com/) | Hiérarchie des libellés, état actif des contrôles segmentés et lisibilité en clair et sombre. |
| [iPhone Simulator](https://github.com/chhavi-garg/iphone-simulator) · chhavi-garg | Comparer les espacements et la présentation des panneaux. |
| [iPhone 12 Clone](https://github.com/withaarzoo/iPhone-12-Clone) · withaarzoo | Observer la disposition des commandes dans un format de téléphone. |
| [iOS 26 Web Clone](https://blink.new/p/ios-26-clone-r94mxsvt) · Blink | Référence visuelle pour la transparence et la hiérarchie. |
| [Safari-Proxy-WebClone](https://github.com/rmellis/Safari-Proxy-WebClone) · rmellis | Restauration du contexte au retour dans une vue et réessai dans la vue qui a échoué. |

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
