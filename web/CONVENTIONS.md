# Conventions de l’interface

## Widgets

- Le catalogue, les variantes et les formats se déclarent dans `public/widgets-variantes.js`. Le widget lit sa configuration et affiche les unités dans le format retenu. Les identifiants de variantes déjà enregistrés restent valides.
- Utiliser un titre court sur une ligne, une icône monochrome et un seul rôle par variante. Les graphiques gardent leurs légendes et leurs infobulles dans la carte. Rendre les valeurs et leur unité lisibles à la taille minimale.
- Les états de chargement, d’absence de données et d’échec utilisent la place libre de la carte. Une réponse partielle affiche les mesures disponibles. Une valeur nulle s’affiche par « — » et zéro garde son unité.
- Réutiliser `planifier` pour les rafraîchissements et le cache des lectures identiques. Les lectures privées passent par une route authentifiée. Une API expose les seules données utiles au rendu.

## Réglages

- Utiliser les composants de `admin/composants-ios.js` pour les groupes et les commandes. Nommer les contrôles, montrer le résultat des actions et garder le focus accessible lorsque la page change.
- Valider les champs de disposition dans `server/disposition.js`. Le navigateur public reçoit la projection publique. Les associations d’appareils et leurs noms personnalisés restent dans la disposition privée.
- Utiliser les formateurs de `public/region.js` pour les nouvelles dates et heures de l’interface. Garder le fuseau d’une source lorsqu’il représente le jour de mesure, par exemple pour les relevés Linky.

## Couleurs et verre

- Utiliser `--verre-voile` pour un arrière-plan de fenêtre, `--verre-commande` pour un panneau de commandes et `--verre-surface` pour les surfaces du portail. Les valeurs sont définies dans `public/style.css`. L’atelier embarqué reprend les jetons dans sa propre feuille, puisque son document a sa propre cascade.
- Vérifier le clair, le sombre et la réduction de transparence. Répartir les informations par type et ajouter un libellé ou un signe lorsque la couleur indique un état.
