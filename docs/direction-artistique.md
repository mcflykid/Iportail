# Direction artistique Iportail — famille iOS / iPadOS

Base : `ddd9955` (= `main`). Pilote réalisé : **Synology**. Les autres apps convergent par lots (section 4).
Audit établi par lecture du code et des recettes ; captures locales sur données fictives (Chromium, WebKit, Safari du simulateur iPad Pro 11″ iOS 27.2).

Pour chaque tâche d’interface, suivre la [liste de contrôle et les règles iPadOS 26](reference-ipados.md).
Le [canevas interactif des apps et widgets](canevas-apps-widgets.html) compare deux applications, les états de leurs données et les six formats de widget avec les jetons du portail. Ouvrir le fichier depuis une copie du dépôt.

Pour chaque application ou widget harmonisé, relever avant la modification ses actions, réglages, vues, mesures, unités, formats et interactions au clavier ou au toucher. Après la modification, rejouer les mêmes parcours sur la même disposition fictive. Conserver les préférences et placements après rechargement. Le calendrier garde sa grille, Fichiers ses vues et ses menus, et chaque widget ses mesures. Le pied commun affiche uniquement une durée relative (« 5 min ») sur tous les formats; « Indisponible » est le seul texte quand aucun horodatage exploitable n’existe. Les états périmés et en échec restent distincts par une icône et un nom accessible relatif, sans heure ni date absolue.

Iportail est un portail web de gestion. L’inspiration iOS guide l’espacement, la hiérarchie des titres et le confort tactile. Les liens, les formulaires, la sélection de texte, le zoom et la navigation clavier suivent les usages du Web. Une commande importante reste identifiable sans survol.

Les titres du socle suivent quatre tailles de référence. Un grand titre fait 32 px, un titre de section 20 px, une barre d’application environ 16 px et un titre de widget 12 px. Utiliser les jetons `--texte-grand-titre`, `--texte-titre` et `--echelle-titres`. Les titres suivent le réglage de taille de texte du portail.

Les titres des widgets suivent « Source - Contenu », alignés à gauche sans icône. Les conteneurs et appareils déjà nommés et les widgets à plusieurs sources gardent leur nom seul.

Pour les compteurs d’un widget, mettre le libellé en gras et la valeur en graisse normale avec des chiffres tabulaires. En moyen, préserver les quatre mesures du conteneur et les compteurs du service au-dessus du pied. Dans « Ajouter un widget », utiliser les sources du portail et afficher « Indisponible » lorsqu’aucune donnée réelle ne peut être présentée. Rejouer ces cas en local avec `npm run recettes:widgets`. La commande utilise des fixtures et exige Chromium et WebKit.

L’accueil et « Ajouter un widget » utilisent les mêmes espacements. Dans une carte à contenu, réserver 8 px en haut et en bas et 12 px sur les côtés. Répartir la hauteur restante entre les rangées de compteurs, les baies, la liste ou le graphique selon la famille. Garder les libellés proches de leur valeur et le pied sur sa propre ligne. Les images bord à bord, les cadrans et les zones tactiles conservent leur géométrie. Vérifier la répartition à taille réelle dans le format le plus contraint et dans un format plus haut, à typographie identique.

### Contrat de présentation pour les développements futurs

- **Accueil et widgets.** Montrer d’abord le nom, la valeur ou l’état principal et son unité. Une tendance, un âge ou une anomalie a sa place s’il change l’interprétation du relevé. Donner accès à la vue détaillée correspondante. Dans un widget Serveur, par exemple, lire immédiatement la charge CPU et l’âge du relevé.
- **Applications.** Répertorier les informations et actions utiles disponibles dans l’API pour ce rôle. Montrer une synthèse à l’ouverture, puis donner accès aux détails par thème, aux historiques et aux options avancées. Dans Serveur, ouvrir par exemple la période et le détail des mesures réellement fournies. Préserver les données partielles, les valeurs nulles et l’origine des mesures. Une valeur inconnue se distingue d’un zéro mesuré.
- **Commandes et repères.** Nommer chaque action par son effet. Garder les gestes, le clavier et le toucher utilisables, les repères visuels cohérents et les réglages avancés faciles à retrouver. L’usage d’une couleur ou d’une icône s’accompagne d’un libellé lorsque le sens peut prêter à confusion.
- **Recette d’un nouveau module.** Avec des réponses d’API fictives représentatives, vérifier que les informations prévues pour le rôle sont consultables, qu’un widget se comprend seul et que le passage au détail conserve le contexte. Rejouer avec données manquantes ou périmées, dans les deux thèmes et avec le texte agrandi.

**Référence pour un conteneur moyen (4 × 2).** Reprendre la carte existante et son bloc Docker. En haut, garder l’identité du conteneur et son point d’état avec un libellé accessible. Grouper CPU, RAM, ↓ RX (réception) et ↑ TX (émission) avec leurs unités. Respecter le choix entre débits et cumuls. Si l’API du service fournit des informations, conserver ses libellés et valeurs, par exemple la file d’attente d’un service média. En bas, réserver une ligne lisible à l’âge du dernier relevé. Conserver les modes Docker seul, service seul et mixte, ainsi que l’exception des conteneurs en réseau hôte dépourvus de compteurs dédiés. Rejouer la carte sur les mêmes données avant et après toute retouche.

Le relevé est une légende commune aux widgets. À la taille de texte normale, elle est plus petite que les numéros de baie, tient sur une ligne et laisse la hauteur disponible aux indicateurs. Si la marge basse le permet, une légende de 12 px utilise 6 px de cette marge. Son texte reste entier et suit le réglage de taille. Le pied est informatif et n’ajoute ni commande, ni infobulle, ni date absolue.

### Idées d’affichage à adapter

Les [crédits et références d’interface](credits-interface.md) relient chaque exemple externe à une adaptation envisagée pour Iportail, avec les critères de vérification des animations.

| Besoin dans Iportail | Interprétation pour le portail | Référence |
|---|---|---|
| Lire un widget de mesures | Montrer la valeur et l’unité en premier, l’évolution sur la période choisie en détail. | [Beszel](https://beszel.dev/), [Netdata](https://learn.netdata.cloud/docs/dashboards-and-charts/) |
| Comparer des mesures dans une app | Nommer les séries et les unités. Utiliser une période commune pour comparer RX et TX et proposer la valeur exacte par point. La première vue privilégie les indicateurs décisifs, les séries détaillées restent consultables par thème. | [Graphiques temporels de Grafana](https://grafana.com/docs/grafana/latest/visualizations/panels-visualizations/visualizations/time-series/) |
| Comprendre un incident | Nommer le service concerné et permettre d’ouvrir son diagnostic en gardant la vue d’ensemble. | [Cockpit](https://cockpit-project.org/) |
| Suivre une opération longue | Afficher l’étape réellement atteinte, puis le résultat ou le moyen de réessayer. | [Dockge](https://github.com/louislam/dockge) |
| Trouver une app | Dans le Store, associer une icône reconnaissable au nom et à l’usage de l’app. Proposer une capture représentative dans la fiche. Distinguer découverte, apps installées, état et action disponible. | [Catalogue CasaOS](https://github.com/IceWhaleTech/CasaOS-AppStore/blob/main/docs/specs/compose-and-x-casaos.md), [Store de ZimaOS](https://community.zimaspace.com/t/zimaos-v1-7-0-release-the-nas-rabbit-hole-starts-here/9062) |

Privilégier l’image quand elle répond plus vite à la question de l’utilisateur. Une miniature aide à reconnaître un fond d’écran, un aperçu montre ce qu’un widget affichera et une courbe révèle une tendance. Prévoir un libellé et un repli si l’image manque. Les captures du catalogue proviennent de données fictives, dans la langue et au format utiles. Conserver le texte pour les nombres précis, les erreurs, les actions et leurs conséquences.

Lancer `npm run recettes:version -- infobulles-rendu` avec Playwright installé. Rejouer avec `PLAYWRIGHT_BROWSER=webkit` pour le moteur utilisé par Safari. Dans la recette des infobulles, viser successivement deux cibles portant des données distinctes. Contrôler le libellé, la valeur, l’unité, le bon rattachement et la lisibilité aux quatre bords de la fenêtre. Essayer à la souris, au clavier et au toucher, puis vérifier la fermeture et la position du focus. Une infobulle peut détailler une information déjà visible. Si son contenu est indispensable à une décision, prévoir un accès explicite au toucher et au clavier.

## Recette réutilisable des interfaces

| Surface | Règle à vérifier | Recette sur données fictives |
| --- | --- | --- |
| Accueil et widgets | Le titre reste lisible et ses commandes tiennent dans la carte. Les valeurs gardent leurs unités. Une donnée absente conserve son état explicite. | `npm run recettes:widgets` et `test/visualisation-supervision-rendu.test.js`. Comparer petit et moyen, puis le plus grand format pris en charge. |
| Fenêtres | Le mode Plein écran et le mode Fenêtres gardent les mêmes actions. Échap ferme la vue prévue et rend le focus au déclencheur. | `npm run recettes:version -- appstore-rendu`. |
| Notifications | Une pile conserve l’ordre et ses compteurs quand elle se déplie. La lecture et le focus restent utilisables. | `npm run recettes:version -- notifications-699-rendu`. Comparer le mouvement normal et réduit. |
| États et variantes visuelles | Une référence de rendu emploie les jetons du portail, les thèmes clair et sombre et des données fictives. | Rejouer le même scénario sous Chromium et WebKit. Pour le verre et l’indicateur d’activité, utiliser les démonstrateurs dans `test/exemples/`. |

Le [canevas des apps et widgets](canevas-apps-widgets.html) reste le point de comparaison visuel. `npm run recettes:interface` rejoue les parcours App Store, Notifications et le prototype d’indicateur avec le navigateur exigé. Pour ajouter une règle, associer une assertion observable à un parcours existant. Lancer `npm run test:version` sur le lot complet et noter séparément les recettes navigateur et les essais sur matériel.

## 1. Principes de présentation

1. **Une fenêtre = une barre d’app + un contenu.** Barre d’app unique (décision du propriétaire, 1er décembre 2026) : **56 px** de haut ; fermer ou retour à gauche (cible 44 px, libellé accessible « Fermer <app> ») ; **le retour est un bouton rond qui ne montre que la flèche**, comme sur iPadOS 26 (décision du propriétaire, 8 décembre 2026), avec un nom accessible et une infobulle qui nomment la page d’arrivée (« Retour à Général ») ; **titre seul, centré sur toute la fenêtre, 16 px semi-gras**, sans sous-titre ni second titre dans le contenu ; **actions en icônes** à droite, à la couleur d’accent de l’app, chacune avec un libellé accessible et une infobulle identiques (« Actualiser <app> », « Ouvrir DSM dans un nouvel onglet »…). Pas de bouton texte ni pleine teinte dans la barre. Composant du socle : `web/public/barre-app.js` (`equiperBarreApp`, `actionBarre`, `iconeBarre`) et la forme `.barre-app` d’`apps-apparence.css` ; une app dont l’accent vit dans sa propre variable le recopie dans `--accent` sur sa fenêtre. Hauteur : 56 px, ou davantage quand la page est réduite à l’échelle (iPad) pour garder des actions de 44 points à l’écran (`--cible-tactile` + 8 px). Variante à contrôle segmenté (Calendrier ; App Store, dont les rubriques forment le segmenté avec la recherche à droite) : le segmenté occupe le centre à la place du titre ; sur téléphone, la recherche passe sous la barre. Fichiers prend la barre commune quand aucun dossier n’est partagé ; avec des dossiers, il garde sa barre d’outils (`.fi-entete`, 56 px au moins, segmenté Récents / Partagé / Explorer au centre). Exceptions : Météo (ciel plein écran sans barre) et Atelier 3D (passe propre). Le titre ne se tronque jamais en dessous de 320 px. Vérifié par `test/barre-app-rendu.test.js`.
2. **Listes groupées.** Titre de groupe en petites capitales grises au-dessus, liste arrondie (14 px), lignes de 40–46 px, filet de 0,5 px commençant à 16 px, valeur à droite en gris secondaire. L’état (Normal, Erreur…) porte une pastille **et** un mot.
3. **Navigation selon la largeur.** ≥ 761 px : barre latérale (ligne choisie = capsule teintée, pictogramme Iportail). ≤ 760 px : segments 3 × 2 sous la barre. Un seul volet affiché à la fois en compact ; bouton retour rond (flèche seule, nom accessible « Retour à <page> ») quand on entre dans un détail. Dans Réglages, la barre latérale flotte au-dessus du fond dans le verre commun (`--verre-surface`), avec un aplat opaque si la transparence est réduite ou si le flou n’est pas pris en charge.
4. **États au même endroit que le contenu** : chargement (indicateur + phrase), vide (phrase utile), erreur (phrase + « Réessayer »), retour d’action (ligne `role="status"` en pied). Aucune erreur seulement en 13 px grisé.
5. **Identité Iportail conservée** : verre (`--verre-commande` pour la barre), pictogrammes maison, teinte Iportail ; pas d’icônes SF Symbols ni de noms Apple.
6. **Tactile, clavier, lisibilité** : cibles ≥ 44 px, focus `:focus-visible` 3 px, flèches/Home/End dans les `tablist`, focus rendu à l’élément d’origine après fermeture/pagination, chiffres tabulaires, `--echelle-texte` respecté, `prefers-reduced-motion` + `body.reduire-animations` pour tout mouvement, `prefers-contrast` renforce filets et textes secondaires, `prefers-reduced-transparency` retire le verre.
7. **Pas de défilement.** Un onglet tient sur un seul écran sur iPad et bureau quand la place le permet. Grouper les mesures, paginer les listes longues ou ouvrir le détail à la demande en conservant toutes les informations. Sur téléphone, le contenu peut défiler.

## 2. Jetons et composants

| Besoin | Existe déjà | Décision |
|---|---|---|
| Fond/surface/texte/secondaire/accent clair-sombre | `web/public/jetons.css` : un seul jeu de rôles ; `--ios-*`, `--app-*`, `--reg-*` et les variables des apps en sont des alias | **Socle.** Les modules consomment ces rôles ; ils n’ajoutent que leurs jetons propres. Toute nouvelle valeur écrite en dur est refusée par `test/jetons.test.js`. |
| Verre | `--verre-voile/commande/surface` (`jetons.css`) | Socle. Barre d’app = `--verre-commande`. |
| Barre d’app | `web/public/barre-app.js` + `.barre-app` (`apps-apparence.css`) | **Socle** (principe 1). Chaque app range sa barre existante avec `equiperBarreApp` ; actions créées par `actionBarre`. |
| Liste groupée (`groupe`, `rangee`) | `admin/composants-ios.js` + CSS enfermé dans `admin/fenetre-reglages.css` (chargé par l’éditeur seulement) | **À extraire dans le socle** (JS vers `public/`, CSS vers une feuille chargée par `index.html`) — lot 0, après fusion de la refonte Réglages. |
| Segmenté / onglets | `segmente` (classe JS `.ios-segmente` ≠ CSS Réglages `.ios-segment`) | Unifier le nom, cible 44 px — lot 0. |
| Feuille modale | `piloterFeuille`, `menuChoix` | Socle après lot 0 (seuil compact 760 px à nommer). |
| Commandes de fenêtre (capsule) | `fenetres.js`, pastilles 28 px | Garder ; ajouter jeton sombre + cible 44 px (changement global, proposition dédiée). |
| Pastille d’état, bloc d’état, pagination sans défilement | propres à chaque app | À factoriser en lot 0 (helpers `etat()`, `pagination()`), en conservant la décision « consultation sans défilement » (DECISIONS.md). |
| Mise en page spécifique (calendrier, fichiers, caméras, courbes) | — | **Reste propre à l’app.** |

Compact = **760 px** partout (aujourd’hui 430/640/720/740/760/1200 selon l’app).

## 3. Grille par app (écarts confirmés)

Légende : F = fermeture/retour · N = navigation · B = boutons · É = états · T = tactile ≥ 44 px · Th = thèmes/compact. ✅ conforme, ⚠ écart, ❌ manque.

### Outils de consultation publics
| App | Écarts confirmés | À garder | Composants à réutiliser |
|---|---|---|---|
| Horloge | F ❌ aucune commande propre (capsule seule) ; titre 17 px ; liste plate sans groupe ; fond sombre `#1c1c1e` ≠ `#101012` | `<time>`, `tabular-nums` | barre d’app, liste groupée |
| Météo | F ❌ aucun bouton fermer (commentaire annonce une croix) ; pas de `h1` ; pas d’état de chargement ; erreur avec esthétique différente | dégradés de ciel, cartes verre, plein écran | barre d’app (fermer en pastille verre), bloc d’état |
| Actualités | F ⚠ « ‹ Retour » dans le contenu, pas dans la barre ; N ⚠ filtres non `tablist`, glyphes texte ▤ ○ ☆ ; accent rose propre + sombre `#000` ; compact par orientation seulement | grille avec « une », retour de focus, mode public réduit | barre d’app avec retour nommé, liste groupée de filtres, segmenté |
| Calendrier | F ❌ pas de bouton fermer ; T ⚠ « × » des feuilles 42 px ; É ⚠ hors ligne = erreur générique | **référence** : pilules verre, titre de période, grille, focus | feuille « Terminé », jetons |

### Appareils et services (privés)
| App | Écarts confirmés | À garder | Composants |
|---|---|---|---|
| **Synology (pilote ✅)** | voir section 5 | pagination sans défilement, clavier, DSM via route privée | — |
| Freebox | F ⚠ « × » absolu superposé à la capsule ; tableaux bruts ; pas de « Réessayer » ; `#0064c8` en dur | pagination mesurée, clavier des onglets, repli `select` | barre d’app, liste groupée, bloc d’état |
| HP DeskJet | F ⚠ « × » 38 px et masqué en grand écran ; fil d’Ariane sans action ; hors ligne = point seul ; polices < 11 px | jauges `progress`, route privée du tableau de bord | barre d’app, pastille d’état, liste groupée |
| Réseau, Serveur, Apple TV, PlayStation, Xbox (`app-source`) | F ❌ aucun bouton (65 px réservés pour la capsule) ; N ⚠ pas de `tablist` ni flèches ; capacité de page figée `115/64` ; accent `#0066cc` ; erreur sans « Réessayer » ; consoles indiscernables | `dl` à lignes 44 px, focus restauré | barre d’app, segmenté, pagination commune |

### Apps riches
| App | Écarts confirmés | À garder | Composants |
|---|---|---|---|
| Fichiers | T ⚠ `fi-plus` 30 px, `fi-cel` 40, `fi-action-menu` 37 ; « Tout désélect. » abrégé ; erreur sans réessai ; boutons `#0a84ff`/`#d70015` en dur ; compact par JS (`< 1200`) | vue Colonnes, menus clavier, restauration du focus | boutons à 3 niveaux, jetons, feuille |
| Maison | F ⚠ « ✕ » à gauche (Fichiers à droite) et 40 px en mobile ; focus `#527dff` 3 px ; thème sombre propre ; 74 hex en dur ; pas de « Réessayer » | onglets en pilule, geste de fermeture, feuilles avec « Terminé » | jetons, focus, bloc d’état |

### Réglages et socle
| Surface | Écarts confirmés | Note |
|---|---|---|
| Réglages (admin) | 2 implémentations de la liste groupée (`.ios-*` admin, `.visiteur-*`) ; segments ~34 px ; sombre par rustines `body.sombre` ; seuils 720 ≠ 760 | **refonte en cours (autre tâche)** : ne pas toucher |
| Fenêtres (`fenetres.js`) | capsule 28 px, couleurs en dur sans sombre ; aucune détection compacte | proposition dédiée |
| Centre de contrôle, notifications, menu contextuel | bons modèles (rôles ARIA, focus) ; hex en dur (`#0a84ff`, `#af1927`) ; positions en px (`right:182px`) | jetons seulement |
| `app-source.css`, `partage.css` | pas de `--echelle-texte` ni réduction d’animation ; `partage` hors `style.css` | lot dédié |
| Dock, flèches de page, recherche | boutons flottants 36 px | cibles à 44 px |

## 4. Feuille de route par lots indépendants

| Lot | Périmètre de fichiers | Prérequis | Critères de réussite |
|---|---|---|---|
| **0 – Socle** | extraire `.ios-*` + `composants-ios.js` vers `web/public/` ; helpers `etat()`, `pastille()`, `pagination()` ; un jeu `--ios-*` | fusion de la refonte Réglages | Réglages inchangés visuellement ; suite Node verte ; une app peut importer sans `/admin/` |
| 1 – Sources | `web/public/app-source.js/css` (+ coquilles Réseau, Serveur, Apple TV, PlayStation, Xbox, Horloge) | lot 0 ou helpers locaux | barre d’app avec fermer 44 px, `tablist`, « Réessayer », une pagination ; 5 apps d’un coup |
| 2 – Freebox | `modules/freebox/*` | fusion Réseau→Freebox livrée | plus de « × » superposé, listes groupées, réessai |
| 3 – HP | `modules/hp/*` | — | fermer 44 px visible, pastille + texte, polices ≥ 11 px |
| 4 – Calendrier + Météo + Actualités | modules concernés ; CSS de `style.css` extrait en feuille de module **après** la refonte Réglages | refonte Réglages fusionnée | bouton fermer, retour nommé, feuilles « Terminé », jetons |
| 5 – Fichiers | `modules/fichiers/*` | — | cibles ≥ 44 px, 3 niveaux de boutons, erreur avec réessai |
| 6 – Maison | `modules/maison/*`, `maison.css`, `electricite.css` | — | jetons partagés, focus unique, fermer 44 px |
| 7 – Fenêtres et surfaces | `fenetres.js`, capsule, dock, `partage.css` | accord sur le changement global | capsule 44 px + sombre, échelle de texte et réduction d’animation partout |

Chaque lot : captures avant/après (clair/sombre, 430, 768, 1280), recette navigateur du module, suite Node verte, module retirable (`MODULES_DESACTIVES`).

## 5. Pilote Synology — pourquoi et quoi

**Choix** : famille « appareils et services » (7 apps y gagnent), JS/CSS entièrement dans `modules/synology/`, aucun fichier partagé avec Réglages (`style.css`, `fenetre-reglages.*`, `accessibilite.js`), Freebox/Réseau ni GTA (`modules/dressing`, `disposition.js`). Tests et recette navigateur existants.

**Changements** (comportements, accès et données inchangés) : barre d’app (fermer 44 px, titre/sous-titre, « Actualiser » principal / « Ouvrir DSM » secondaire) ; barre latérale iPadOS avec pictogrammes ; segments 3 × 2 en compact ; listes groupées ; pastilles d’état avec texte ; pagination en capsules (toujours sans défilement) ; chargement avec indicateur ; erreur avec « Réessayer » ; sombre/clair via la couche partagée ; contraste renforcé (`prefers-contrast`) ; animation coupée si réduction demandée ; marges `safe-area` en compact.

**Décision révisée** : la taille de page passe à 1 élément jusqu’à 900 px de hauteur (avant 740) car les lignes iOS sont plus hautes (≥ 40 px) ; la décision « consultation sans défilement » est conservée.

**À arbitrer par le propriétaire** : conserver la pagination (iPad sans défilement) ou passer à des listes qui défilent comme dans iOS ? Recommandation : conserver pour les apps de consultation (décision existante), défilement pour Fichiers/Actualités.

## 6. Limites

Pas d’essai sur le NAS réel ni sur iPhone ; Xcode : simulateur iPad Pro 11″ partagé avec d’autres tâches (un seul utilisé, remis en apparence claire). Safari Mac non piloté (WebKit de Playwright utilisé comme proxy). Pas de test de VoiceOver. Le portail complet (dock, capsule `equiperFenetre`) n’est pas intégré à la recette Synology : fixtures isolées.
