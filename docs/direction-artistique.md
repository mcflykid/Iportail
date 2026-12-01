# Direction artistique iPortail — famille iOS / iPadOS

Base : `ddd9955` (= `main`). Pilote réalisé : **Synology**. Les autres apps convergent par lots (section 4).
Audit établi par lecture du code et des recettes ; captures locales sur données fictives (Chromium, WebKit, Safari du simulateur iPad Pro 11″ iOS 27.2).

## 1. Principes (ce qui fait « iOS » sans copier Apple)

1. **Une fenêtre = une barre d’app + un contenu.** Barre d’app unique (décision du propriétaire, 1er décembre 2026) : **56 px** de haut ; fermer ou retour nommé à gauche (cible 44 px, libellé accessible « Fermer <app> ») ; **titre seul, centré sur toute la fenêtre, 17 px semi-gras**, sans sous-titre ni second titre dans le contenu ; **actions en icônes** à droite, à la couleur d’accent de l’app, chacune avec un libellé accessible et une infobulle identiques (« Actualiser <app> », « Ouvrir DSM dans un nouvel onglet »…). Pas de bouton texte ni pleine teinte dans la barre. Composant du socle : `web/public/barre-app.js` (`equiperBarreApp`, `actionBarre`, `iconeBarre`) et la forme `.barre-app` d’`apps-apparence.css` ; une app dont l’accent vit dans sa propre variable le recopie dans `--accent` sur sa fenêtre. Hauteur : 56 px, ou davantage quand la page est réduite à l’échelle (iPad) pour garder des actions de 44 points à l’écran (`--cible-tactile` + 8 px). Variante à contrôle segmenté (Calendrier ; App Store, dont les rubriques forment le segmenté avec la recherche à droite) : le segmenté occupe le centre à la place du titre ; sur téléphone, la recherche passe sous la barre. Fichiers prend la barre commune quand aucun dossier n’est partagé ; avec des dossiers, il garde sa barre d’outils (`.fi-entete`, 56 px au moins, segmenté Récents / Partagé / Explorer au centre). Exceptions : Météo (ciel plein écran sans barre) et Atelier 3D (passe propre, iportail-29). Le titre ne se tronque jamais en dessous de 320 px. Vérifié par `test/barre-app-rendu.test.js`.
2. **Listes groupées.** Titre de groupe en petites capitales grises au-dessus, liste arrondie (14 px), lignes de 40–46 px, filet de 0,5 px commençant à 16 px, valeur à droite en gris secondaire. L’état (Normal, Erreur…) porte une pastille **et** un mot.
3. **Navigation selon la largeur.** ≥ 761 px : barre latérale (ligne choisie = capsule teintée, pictogramme iPortail). ≤ 760 px : segments 3 × 2 sous la barre. Un seul volet affiché à la fois en compact ; retour nommé quand on entre dans un détail.
4. **États au même endroit que le contenu** : chargement (indicateur + phrase), vide (phrase utile), erreur (phrase + « Réessayer »), retour d’action (ligne `role="status"` en pied). Aucune erreur seulement en 13 px grisé.
5. **Identité iPortail conservée** : verre (`--verre-commande` pour la barre), pictogrammes maison, teinte iPortail ; pas d’icônes SF Symbols ni de noms Apple.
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

**À arbitrer par Jérémie** : conserver la pagination (iPad sans défilement) ou passer à des listes qui défilent comme dans iOS ? Recommandation : conserver pour les apps de consultation (décision existante), défilement pour Fichiers/Actualités.

## 6. Limites

Pas d’essai sur le NAS réel ni sur iPhone ; Xcode : simulateur iPad Pro 11″ partagé avec d’autres tâches (un seul utilisé, remis en apparence claire). Safari Mac non piloté (WebKit de Playwright utilisé comme proxy). Pas de test de VoiceOver. Le portail complet (dock, capsule `equiperFenetre`) n’est pas intégré à la recette Synology : fixtures isolées.
