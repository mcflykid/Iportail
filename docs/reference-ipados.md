# Référence iPadOS 26 pour Iportail

Le guide de l’iPad et les sessions WWDC 2025 décrivent la version 26. Les Human Interface Guidelines (HIG) et les pages des frameworks évoluent. On en retient les principes applicables à cette version. Les [gabarits Apple](https://developer.apple.com/design/resources/) évoluent aussi. Vérifier la version avant de comparer une mesure. Les liens en Markdown donnent accès au texte officiel. Les API natives décrivent le comportement à reproduire dans Safari.

## Choix propres à Iportail

- Les points Apple servent de repères. Sur le web, mesurer le rendu et la zone active en pixels CSS après mise à l’échelle.
- À l’accueil, une cellule de référence mesure 76 px et l’écart 20 px. Petit 2 × 2, moyen 4 × 2 et grand 4 × 4 donnent 172 × 172, 364 × 172 et 364 × 364 px. Réduire uniformément si nécessaire. Ne jamais allonger une rangée pour remplir la fenêtre.
- En consultation sur tablette, vérifier 14 × 8 en paysage et 8 × 12 en portrait. Répartir le surplus sur des pages accessibles au balayage, avec points et dock en bas. Aucun défilement vertical de l’accueil sur tablette et ordinateur.
- Garder le point d’état accessible des conteneurs et la fraîcheur du relevé sur leur carte. Les affiches de Plex et Kavita restent entières, deux par vue dans le grand widget des ajouts récents.

## Contrôle de chaque écran

- [ ] Comparer la même vue à une capture réelle d’iPadOS 26, puis tester en clair et sombre sur téléphone, tablette et bureau.
- [ ] Tourner la tablette, réduire la fenêtre, agrandir le texte et activer la réduction des animations et des transparences.
- [ ] Mesurer les deux axes de chaque commande centrée. Tolérance locale de 1 px. Vérifier les cibles au toucher et le parcours au clavier, y compris le retour du focus.
- [ ] Tester chargement, contenu, absence de résultat et erreur sur données fictives. Relever les numéros de règles concernés et les essais manquants.

## Accueil et widgets

- **R01** Maintenir le doigt sur le fond de l’accueil jusqu’au tremblement des icônes pour entrer en édition. [Guide iPadOS 26](https://support.apple.com/guide/ipad/customize-apps-and-widgets-on-the-home-screen-ipad1b2665da/26/ipados/26)
- **R02** Dans la personnalisation, passer aux grandes icônes masque les noms des apps. [Guide iPadOS 26](https://support.apple.com/guide/ipad/customize-apps-and-widgets-on-the-home-screen-ipad1b2665da/26/ipados/26)
- **R03** En apparence automatique, les icônes et widgets suivent la transition entre clair et sombre. [Guide iPadOS 26](https://support.apple.com/guide/ipad/customize-apps-and-widgets-on-the-home-screen-ipad1b2665da/26/ipados/26)
- **R04** Au maintien sur une icône, proposer des raccourcis vers des actions fréquentes de cette app. [HIG · home screen quick actions](https://developer.apple.com/design/human-interface-guidelines/home-screen-quick-actions.md)
- **R05** Associer un point à chaque page de même niveau et distinguer la page active à chaque déplacement. [HIG · page controls](https://developer.apple.com/design/human-interface-guidelines/page-controls.md)
- **R06** Distinguer les familles système petite, moyenne, grande et très grande sur iPad. Une famille ne définit aucune dimension universelle en pixels. [WidgetKit · widgetfamily](https://developer.apple.com/documentation/widgetkit/widgetfamily.md)
- **R07** Déclarer les familles prises en charge et choisir une composition adaptée à la famille courante. [WidgetKit · supporting additional widget sizes](https://developer.apple.com/documentation/widgetkit/supporting-additional-widget-sizes.md)
- **R08** En petit, rendre une information principale immédiatement lisible. En agrandissant, ajouter du contexte utile. [HIG · widgets](https://developer.apple.com/design/human-interface-guidelines/widgets.md)
- **R09** Partir de 16 points de marge pour la plupart des widgets. Aligner textes et images dans cette zone. [HIG · widgets](https://developer.apple.com/design/human-interface-guidelines/widgets.md)
- **R10** Ouvrir la destination qui correspond au contenu touché, par exemple la prévision de la ville affichée. [HIG · widgets](https://developer.apple.com/design/human-interface-guidelines/widgets.md)
- **R11** Donner à chaque exemplaire ses propres paramètres pour montrer deux lieux différents sur une même page. [WidgetKit · making a configurable widget](https://developer.apple.com/documentation/widgetkit/making-a-configurable-widget.md)
- **R12** Pour agir sans quitter le widget, utiliser un bouton pour une action et un interrupteur pour une valeur binaire. [WidgetKit · adding interactivity to widgets and live activities](https://developer.apple.com/documentation/widgetkit/adding-interactivity-to-widgets-and-live-activities.md)
- **R13** Préparer des entrées datées quand le contenu futur est prévisible. Une demande de mise à jour ne garantit pas une exécution à la seconde. [WidgetKit · keeping a widget up to date](https://developer.apple.com/documentation/widgetkit/keeping-a-widget-up-to-date.md)
- **R14** Fournir un aperçu représentatif à la galerie et un état provisoire adapté au chargement. [WidgetKit · creating a widget extension](https://developer.apple.com/documentation/widgetkit/creating-a-widget-extension.md)

## Fenêtres et navigation

- **R15** Redimensionner progressivement la fenêtre. Garder la sélection et adapter le nombre de colonnes à la largeur disponible. [WWDC25 · 208](https://developer.apple.com/videos/play/wwdc2025/208/)
- **R16** Pour une hiérarchie profonde, utiliser une barre latérale où les rubriques peuvent se déplier. [WWDC25 · 208](https://developer.apple.com/videos/play/wwdc2025/208/)
- **R17** Aligner les éléments apparentés sur un même bord et réserver le retrait aux relations hiérarchiques. [HIG · layout](https://developer.apple.com/design/human-interface-guidelines/layout.md)
- **R18** Tenir les commandes indispensables dans la zone sûre après rotation ou changement de fenêtre. [HIG · layout](https://developer.apple.com/design/human-interface-guidelines/layout.md)
- **R19** Organiser deux ou trois colonnes. La sélection à gauche définit ce qui apparaît à droite. [SwiftUI · navigationsplitview](https://developer.apple.com/documentation/swiftui/navigationsplitview.md)
- **R20** Quand la place manque, replier la présentation en une colonne et permettre le retour vers la précédente. [UIKit · uisplitviewcontroller](https://developer.apple.com/documentation/uikit/uisplitviewcontroller.md)
- **R21** Ouvrir le détail au-dessus de la liste et dépiler un niveau à chaque retour. [SwiftUI · navigationstack](https://developer.apple.com/documentation/swiftui/navigationstack.md)
- **R22** Actualiser le titre et les commandes de navigation selon la vue au premier plan. [UIKit · uinavigationbar](https://developer.apple.com/documentation/uikit/uinavigationbar.md)
- **R23** Accompagner les destinations de symboles familiers et regrouper les rubriques repliables. [HIG · sidebars](https://developer.apple.com/design/human-interface-guidelines/sidebars.md)
- **R24** Garder les onglets pour les destinations de premier niveau. Conserver leur place même si une rubrique est vide. [HIG · tab bars](https://developer.apple.com/design/human-interface-guidelines/tab-bars.md)
- **R25** Garder les commandes fréquentes visibles et regrouper les actions secondaires dans un menu Plus. [HIG · toolbars](https://developer.apple.com/design/human-interface-guidelines/toolbars.md)
- **R26** Regrouper les actions d’une même fonction dans une même zone de la barre. [SwiftUI · toolbaritemgroup](https://developer.apple.com/documentation/swiftui/toolbaritemgroup.md)
- **R27** Un espace flexible répartit les commandes et sépare par défaut leurs fonds de verre. [WWDC25 · 284](https://developer.apple.com/videos/play/wwdc2025/284/) [UIKit · uitoolbar](https://developer.apple.com/documentation/uikit/uitoolbar.md)
- **R28** Laisser le contenu passer sous les barres transparentes et contrôler la lisibilité à leur bord pendant le défilement. [WWDC25 · 284](https://developer.apple.com/videos/play/wwdc2025/284/)

## Verre, couleur et images

- **R29** Au déplacement, le verre réagit au fond et au geste. Vérifier la lisibilité sur fond clair puis chargé. [WWDC25 · 219](https://developer.apple.com/videos/play/wwdc2025/219/)
- **R30** Réserver le verre à la couche de navigation et de commandes. Employer les matériaux de contenu pour les cartes internes. [HIG · materials](https://developer.apple.com/design/human-interface-guidelines/materials.md)
- **R31** Limiter le verre clair aux compositions riches en images. Contrôler le contraste des signes superposés. [HIG · materials](https://developer.apple.com/design/human-interface-guidelines/materials.md)
- **R32** Pour une capsule, prendre un rayon égal à la moitié de la hauteur. [WWDC25 · 356](https://developer.apple.com/videos/play/wwdc2025/356/)
- **R33** Pour des coins concentriques, retrancher le retrait au rayon extérieur tant que le rayon intérieur reste positif. [WWDC25 · 356](https://developer.apple.com/videos/play/wwdc2025/356/)
- **R34** Examiner les fonds personnalisés des barres et enlever ceux qui masquent la matière système. [technologyoverviews · adopting liquid glass](https://developer.apple.com/documentation/technologyoverviews/adopting-liquid-glass.md)
- **R35** Affecter un même sens à chaque couleur fonctionnelle dans toutes les vues. [HIG · color](https://developer.apple.com/design/human-interface-guidelines/color.md)
- **R36** Vérifier images et icônes dans les deux apparences, notamment les contours sombres sur fond sombre. [HIG · dark mode](https://developer.apple.com/design/human-interface-guidelines/dark-mode.md)
- **R37** Conserver les proportions de l’image au redimensionnement. Choisir le cadrage selon la partie à préserver. [HIG · images](https://developer.apple.com/design/human-interface-guidelines/images.md)
- **R38** Tester la silhouette de l’icône dans ses différentes apparences et à petite taille. [HIG · app icons](https://developer.apple.com/design/human-interface-guidelines/app-icons.md)
- **R39** Accorder le poids des symboles au texte voisin et vérifier leur alignement optique. [HIG · sf symbols](https://developer.apple.com/design/human-interface-guidelines/sf-symbols.md)

## Texte et accessibilité

- **R40** Sur iPadOS, utiliser 17 points comme corps par défaut et 11 points comme minimum recommandé pour un style personnalisé. [HIG · typography](https://developer.apple.com/design/human-interface-guidelines/typography.md)
- **R41** Préférer les styles système qui s’adaptent à la taille du texte. Vérifier les libellés longs au plus grand réglage. [HIG · typography](https://developer.apple.com/design/human-interface-guidelines/typography.md)
- **R42** Comparer texte et fond. Le tableau Apple indique 4,5 pour 1 jusqu’à 17 points, 3 pour 1 à 18 points ou en gras. [HIG · accessibility](https://developer.apple.com/design/human-interface-guidelines/accessibility.md)
- **R43** Doubler les couleurs porteuses de sens par une forme, un symbole ou un texte. [HIG · accessibility](https://developer.apple.com/design/human-interface-guidelines/accessibility.md)
- **R44** Parcourir la vue sans la regarder. Donner un nom utile à chaque commande et restituer sa valeur ou son état. [HIG · voiceover](https://developer.apple.com/design/human-interface-guidelines/voiceover.md)
- **R45** Nommer une action par un verbe court qui permet de prévoir son résultat. [HIG · writing](https://developer.apple.com/design/human-interface-guidelines/writing.md)
- **R46** En lecture inversée, retourner les flèches de navigation et conserver le sens propre des logos. [HIG · right to left](https://developer.apple.com/design/human-interface-guidelines/right-to-left.md)
- **R47** Viser une surface de toucher d’au moins 44 × 44 points, même pour un petit pictogramme. [HIG · buttons](https://developer.apple.com/design/human-interface-guidelines/buttons.md)
- **R48** Afficher un état enfoncé dès le contact. Distinguer le choix principal par son style à taille égale. [HIG · buttons](https://developer.apple.com/design/human-interface-guidelines/buttons.md)

## Gestes, mouvements et saisie

- **R49** Offrir une commande visible pour les actions qui dépendent d’un geste difficile à découvrir. [HIG · gestures](https://developer.apple.com/design/human-interface-guidelines/gestures.md)
- **R50** Pendant le glissement, faire suivre l’objet par le doigt. À la fin, limiter l’animation au retour utile. [HIG · motion](https://developer.apple.com/design/human-interface-guidelines/motion.md)
- **R51** Lorsque la réduction des animations est demandée, supprimer les grands déplacements décoratifs. [HIG · motion](https://developer.apple.com/design/human-interface-guidelines/motion.md)
- **R52** Au survol, signaler ce qui est actif sans réserver une fonction au pointeur. [HIG · pointing devices](https://developer.apple.com/design/human-interface-guidelines/pointing-devices.md)
- **R53** Tester les raccourcis courants avec un clavier externe et conserver leur sens habituel. [HIG · keyboards](https://developer.apple.com/design/human-interface-guidelines/keyboards.md)
- **R54** Distinguer la zone de dépôt valide avant le lâcher et annuler sans perte en dehors de la cible. [HIG · drag and drop](https://developer.apple.com/design/human-interface-guidelines/drag-and-drop.md)
- **R55** Réserver l’interrupteur à deux états opposés dont le changement s’applique aussitôt. [HIG · toggles](https://developer.apple.com/design/human-interface-guidelines/toggles.md)
- **R56** Présenter des choix étroitement liés avec des segments de largeur comparable et un état sélectionné visible. [HIG · segmented controls](https://developer.apple.com/design/human-interface-guidelines/segmented-controls.md)
- **R57** Maintenir une indication du contenu attendu après disparition du texte indicatif. [HIG · text fields](https://developer.apple.com/design/human-interface-guidelines/text-fields.md)

## Réglages, listes et recherche

- **R58** Mettre les préférences rarement modifiées dans les réglages et garder les commandes courantes dans leur contexte. [HIG · settings](https://developer.apple.com/design/human-interface-guidelines/settings.md)
- **R59** Découper la liste en sections dont les en-têtes expliquent la relation entre les lignes. [SwiftUI · list](https://developer.apple.com/documentation/swiftui/list.md)
- **R60** Séparer visuellement les groupes et aligner les libellés pour comparer les lignes en un regard. [HIG · lists and tables](https://developer.apple.com/design/human-interface-guidelines/lists-and-tables.md)
- **R61** Indiquer par le sens du chevron si le groupe est ouvert ou fermé. [HIG · disclosure controls](https://developer.apple.com/design/human-interface-guidelines/disclosure-controls.md)
- **R62** Lier le champ à la requête courante et préciser le périmètre dans l’invite. [SwiftUI · searchable](https://developer.apple.com/documentation/swiftui/view/searchable(text:placement:prompt:).md)
- **R63** Mettre à jour la liste des résultats à mesure que le texte change. [UIKit · uisearchcontroller](https://developer.apple.com/documentation/uikit/uisearchcontroller.md)
- **R64** Prévoir une action pour effacer la saisie et une autre pour quitter la recherche. [UIKit · uisearchbar](https://developer.apple.com/documentation/uikit/uisearchbar.md)
- **R65** Si aucune réponse ne correspond, montrer la requête et proposer une façon de l’élargir. [HIG · searching](https://developer.apple.com/design/human-interface-guidelines/searching.md)

## Menus, feuilles et alertes

- **R66** Limiter le menu aux commandes qui concernent l’objet visé et offrir ces actions aussi dans l’interface principale. [HIG · context menus](https://developer.apple.com/design/human-interface-guidelines/context-menus.md)
- **R67** Au maintien ou clic secondaire, construire le menu pour l’élément situé au point d’interaction. [UIKit · uicontextmenuinteraction](https://developer.apple.com/documentation/uikit/uicontextmenuinteraction.md)
- **R68** Donner un sous-menu aux actions apparentées et séparer les groupes indépendants. [UIKit · uimenu](https://developer.apple.com/documentation/uikit/uimenu.md)
- **R69** Identifier la commande d’ouverture par un titre ou symbole qui décrit les choix proposés. [SwiftUI · menu](https://developer.apple.com/documentation/swiftui/menu.md)
- **R70** Afficher une seule feuille depuis la vue principale. Réserver les parcours longs à une vue dédiée. [HIG · sheets](https://developer.apple.com/design/human-interface-guidelines/sheets.md)
- **R71** Synchroniser l’affichage avec une valeur booléenne et actualiser la vue d’origine à la fermeture. [SwiftUI · sheet](https://developer.apple.com/documentation/swiftui/view/sheet(ispresented:ondismiss:content:).md)
- **R72** Définir les hauteurs d’arrêt de la feuille, par exemple moyenne puis grande, dans l’ordre croissant. [UIKit · uisheetpresentationcontroller](https://developer.apple.com/documentation/uikit/uisheetpresentationcontroller.md)
- **R73** Ancrer le panneau à la commande qui l’ouvre et le repositionner lorsque la fenêtre change. [HIG · popovers](https://developer.apple.com/design/human-interface-guidelines/popovers.md)
- **R74** Réserver une alerte aux situations qui justifient une interruption. Nommer précisément la conséquence de l’action. [HIG · alerts](https://developer.apple.com/design/human-interface-guidelines/alerts.md)
- **R75** Regrouper les nouvelles concernant le même événement et éviter les rappels identiques. [HIG · notifications](https://developer.apple.com/design/human-interface-guidelines/notifications.md)
- **R76** Expliquer l’usage de la donnée au moment où la fonction nécessite l’autorisation. [HIG · privacy](https://developer.apple.com/design/human-interface-guidelines/privacy.md)
- **R77** Afficher une progression mesurée quand la durée est estimable et un indicateur indéterminé sinon. [HIG · progress indicators](https://developer.apple.com/design/human-interface-guidelines/progress-indicators.md)

## Écarts à vérifier par priorité

Relevé du 12 décembre 2026. Les lignes localisent les styles ou comportements à examiner. La cascade CSS, les zones tactiles étendues et les préférences système peuvent modifier le résultat. Confirmer les dimensions dans Safari avant toute correction. Priorité forte pour une action sensible, une perte de repères ou une commande potentiellement inaccessible, moyenne pour la lecture et faible pour les détails secondaires.

| Priorité | Fichier et ligne | Observation | Correction à vérifier | Repère |
| --- | --- | --- | --- | --- |
| Fort | `web/public/grille-accueil.js:5` | En portrait, l’édition quitte la grille de consultation. | Garder les emplacements visibles lors du passage en édition et tester le retour en paysage. | R15 |
| Fort | `web/public/accessibilite.js:99` | La page compacte peut descendre à 75 %, commandes comprises. | Mesurer les cibles après réduction et répartir le surplus sur une page supplémentaire si besoin. | R47 |
| Fort | `web/public/plein-ecran.css:29` | La cloche est dessinée dans 30 × 30 px sans hauteur minimale. | Étendre la cible autour du dessin et tester ses quatre bords sans empiéter sur le voisin. | R47 |
| Fort | `web/admin/reglages-general.js:67` | La remise à zéro ouvre une confirmation du navigateur. | Nommer le bouton Réinitialiser dans une alerte accessible et conserver l’annulation par défaut. | R74 |
| Fort | `web/admin/editeur-pages.js:148` | La suppression d’une page remplie utilise une confirmation générique et « élément(s) ». | Indiquer le nombre avec le bon pluriel et distinguer Supprimer de Conserver. | R74 |
| Fort | `web/admin/editeur.js:379` | Deux chemins de sortie interrogent différemment sur la perte des changements. | Réutiliser une même alerte, tester la reprise de saisie après annulation. | R74 |
| Fort | `modules/maison/portail/aidot-reglages.js:158` | Une confirmation native interrompt le retrait d’un groupe. | Nommer le groupe et l’action destructive dans le dialogue commun, rendre le focus à la ligne. | R74 |
| Fort | `web/admin/notifications-reglages.js:303` | Le retrait d’un salon présente un numéro technique et une confirmation du navigateur. | Montrer le nom compréhensible et le compte concerné, avec une commande Retirer explicite. | R45 |
| Fort | `web/public/style.css:115` | Le message hors ligne est produit en CSS à une position fixe. | Vérifier sa restitution vocale, prévoir une zone de texte qui ne couvre aucune mesure. | R44 |
| Moyen | `web/public/affichage.js:271` | Les noms d’apps rétrécissent jusqu’à 10 px. | Privilégier un nom court et garder le nom complet accessible à taille accrue. | R40 |
| Moyen | `web/admin/reglages-navigation.css:44` | Le bouton Retour n’ajoute que 4 px au-dessus et au-dessous du texte. | Vérifier la hauteur réellement cliquable et étendre la cible à 44 px de référence. | R47 |
| Moyen | `web/admin/reglages-navigation.css:187` | La recherche latérale compacte n’a que 5 px de marge verticale interne. | Rendre tout le cadre actif, vérifier le toucher près de la loupe. | R47 |
| Moyen | `web/admin/reglages-navigation.css:29` | Le sous-titre long est limité à une ligne dans le style courant. | Permettre une deuxième ligne pour un choix ambigu, tester avec du texte agrandi. | R41 |
| Moyen | `web/admin/fenetre-reglages.css:97` | L’aperçu des notifications combine gris fixe, 10 px et troncature. | Employer une couleur secondaire adaptative et mesurer le contraste dans les deux thèmes. | R42 |
| Moyen | `web/public/partage.css:18` | Les boutons du chemin ne réservent que 4 px au-dessus et au-dessous. | Agrandir les cibles sans fusionner deux niveaux adjacents. | R47 |
| Moyen | `web/public/style.css:65` | Le style de base des flèches de navigation fait 32 × 28 px. | Contrôler la surface finale dans les vues qui le réutilisent et agrandir la zone active. | R47 |
| Moyen | `modules/maison/portail/electricite.css:137` | La propriété censée garder les graduations ensemble a un nom CSS invalide. | Rétablir white-space et tester les graduations avec des nombres longs. | R17 |
| Moyen | `modules/maison/portail/electricite.css:219` | Le tableau de comparaison utilise le même nom invalide pour ses cellules. | Garder valeur et unité sur la même ligne et contrôler la largeur en fenêtre étroite. | R60 |
| Moyen | `modules/maison/portail/maison.css:39` | L’en-tête caméra emploie une propriété invalide et permet une coupure au milieu d’un mot. | Rétablir le retour normal et vérifier un nom composé sur deux lignes. | R41 |
| Moyen | `modules/freebox/portail/freebox.css:59` | Toutes les cellules autorisent une coupure arbitraire. | Limiter cette solution aux chaînes indivisibles et préserver les unités. | R60 |
| Moyen | `modules/horloge/portail/horloge.css:52` | Un nom de ville peut être coupé à toute lettre. | Tester un nom composé, privilégier les espaces et garder l’heure alignée. | R17 |
| Moyen | `modules/appstore/portail/appstore.css:71` | Le mode étroit fixe les rubriques à 10,5 px. | Préserver un corps lisible et raccourcir les destinations avant de réduire le texte. | R40 |
| Moyen | `modules/actualites/portail/actualites.css:38` | La source est en capitales à 10,5 px. | Préserver la casse des marques et augmenter la taille au réglage de lecture agrandie. | R41 |
| Moyen | `modules/calendrier/portail/widgets/sorties.css:11` | L’état à 10 px occupe un coin fixe avec opacité réduite. | Réserver une colonne à cet état et tester son contraste contre le fond réel. | R42 |
| Moyen | `modules/synology/portail/widgets/synology.css:19` | Les numéros de baie descendent à 10 px. | Adapter le nombre de baies par ligne et garder les numéros lisibles. | R08 |
| Moyen | `modules/freebox/portail/widgets/freebox.css:50` | Les légendes de mesures restent à 10 px. | Réduire le nombre de détails en petit et agrandir les unités restantes. | R08 |
| Moyen | `web/public/widget-lecture.css:99` | La pastille de lecture conserve 10,5 px même en grand. | Tirer parti de la place supplémentaire pour suivre l’échelle de texte. | R41 |
| Faible | `modules/musique/portail/musique.css:172` | Le repère de répétition utilise 10 px sur 14 px. | Agrandir le chiffre et vérifier son centrage avec chaque graisse. | R40 |
| Faible | `modules/serveur/portail/serveur.js:208` | L’heure de lecture apparaît aussi pour un relevé frais. | Dans l’app, déplacer l’heure dans le détail et signaler un retard dans la vue principale. | R17 |
| Faible | `modules/synology/portail/synology.js:245` | Le texte de fraîcheur et le signalement de démonstration partagent la même ligne. | Conserver le signalement, afficher l’heure à la demande hors retard. | R17 |
| Faible | `web/public/style.css:2487` | La mention de démonstration média utilise 9 px. | Assurer la lisibilité de cette distinction sans masquer les titres. | R40 |
| Faible | `web/public/style.css:2517` | Le podium limite chaque nom à une ligne de 10 px. | Réserver deux lignes aux noms longs et maintenir les rangs alignés. | R41 |
| Faible | `web/public/style.css:3292` | Le détail des baies du serveur utilise 9 px avec ellipse. | Limiter la carte au numéro et à l’état, ouvrir le détail au toucher. | R08 |
| Faible | `web/public/ecran-verrouille.css:41` | Un reflet décoratif se répète toutes les neuf secondes hors réduction des animations. | Comparer un reflet ponctuel à l’ouverture puis une heure stable. | R50 |
