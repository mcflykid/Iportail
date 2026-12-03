# Conventions de l’interface

## Widgets

- Le catalogue, les variantes et les formats se déclarent dans `public/widgets-variantes.js`. Le widget lit sa configuration et affiche les unités dans le format retenu. Les identifiants de variantes déjà enregistrés restent valides.
- Toutes les cartes de widget (`.carte`, `.prive-carte`, `.disques`) partagent la matière et les couleurs de texte du thème : verre clair et texte foncé en clair, verre sombre et texte clair en sombre, aplat opaque en réduction de transparence ou en contraste. Seul le contenu porte une identité (ciel de Météo, affiches, cadran, accents de marque). Les remplissages internes dérivent de `currentColor` (par exemple `color-mix(in srgb, currentColor 9%, transparent)`) pour rester visibles dans les deux thèmes. Une carte garde le retrait commun de 14 px en haut et 16 px sur les côtés.
- Utiliser un titre court sur une ligne, une icône monochrome et un seul rôle par variante. Les graphiques gardent leurs légendes et leurs infobulles dans la carte. Rendre les valeurs et leur unité lisibles à la taille minimale.
- Les états de chargement, d’absence de données et d’échec utilisent la place libre de la carte. Une réponse partielle affiche les mesures disponibles. Une valeur nulle s’affiche par « — » et zéro garde son unité.
- Réutiliser `planifier` pour les rafraîchissements et le cache des lectures identiques. Les lectures privées passent par une route authentifiée. Une API expose les seules données utiles au rendu.

## Réglages

- Utiliser les composants de `admin/composants-ios.js` pour les groupes et les commandes. Nommer les contrôles, montrer le résultat des actions et garder le focus accessible lorsque la page change.
- Valider les champs de disposition dans `server/disposition.js`. Le navigateur public reçoit la projection publique. Les associations d’appareils et leurs noms personnalisés restent dans la disposition privée.
- Utiliser les formateurs de `public/region.js` pour les nouvelles dates et heures de l’interface. Garder le fuseau d’une source lorsqu’il représente le jour de mesure, par exemple pour les relevés Linky.

## Jetons, couleurs et verre

- `public/jetons.css` est la seule feuille qui porte les valeurs de présentation du socle : police et tailles de texte, espacements, cible tactile, rayons, matières, ombres, durées et couleurs par rôle en clair et en sombre. Toutes les pages qui chargent `style.css` la chargent juste avant.
- Utiliser les rôles plutôt que des valeurs : `--fond-app`, `--surface`, `--surface-elevee`, `--remplissage`, `--texte-principal`, `--texte-secondaire`, `--filet-couleur`, `--contour-fort`, `--accent` pour le texte et les commandes d’action, `--accent-vif` pour un indicateur sans texte, `--accent-plein` et `--sur-accent-plein` pour un bouton plein à texte blanc, `--focus`, `--selection`, `--succes`, `--attention`, `--erreur`, `--info` (et leurs variantes `-vif` pour les pastilles). Les rayons suivent la surface : `--rayon-commande`, `--rayon-groupe`, `--rayon-widget`, `--rayon-fenetre`, `--rayon-feuille`, `--rayon-dock`, `--rayon-pilule`.
- Utiliser `--verre-voile` pour un arrière-plan de fenêtre, `--verre-commande` pour un panneau de commandes et `--verre-surface` pour les surfaces du portail, avec un fond `--carte-verre` ou `--commande-verre`. La réduction de transparence et le contraste les remplacent par `--carte-opaque` et `--commande-opaque` sans flou.
- Les anciens noms `--ios-*`, `--app-*`, `--reg-*` et les variables des apps sont des alias des rôles. Ne pas leur donner de valeur littérale. Un alias se calcule là où il est déclaré : le redéclarer partout où un rôle change de valeur.
- `test/jetons.test.js` refuse toute nouvelle couleur, tout nouveau flou et tout nouveau rayon écrits en dur dans les feuilles de `web/`. Quand une PR en retire, mettre l’inventaire à jour avec `node outils/inventaire-css.mjs --ecrire`.
- Le seuil compact des fenêtres vaut `--seuil-compact` (760 px utiles) : au-dessus, barre latérale et détail ; à 760 px et en dessous, un volet à la fois avec retour nommé. Les requêtes `@media` et `@container` ne lisent pas les variables : y recopier `760px` / `761px`. En JavaScript, importer `SEUIL_COMPACT` ou `estCompact()` de `public/seuils.js`.
- Les fenêtres reçoivent leurs commandes du socle (`equiperFenetre`) : cible de 44 pt réels (`--cible-tactile`), matière `--commande-verre`, cadre fenêtré `--rayon-fenetre` et `--ombre-flottante`. Le trait d’accueil est commun à toutes les apps du socle.
- L’atelier embarqué reprend les jetons dans sa propre feuille, puisque son document a sa propre cascade.
- Vérifier le clair, le sombre, le contraste renforcé et la réduction de transparence. Répartir les informations par type et ajouter un libellé ou un signe lorsque la couleur indique un état.
