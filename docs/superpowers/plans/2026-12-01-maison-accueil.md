# Maison : onglet Accueil — plan (étape 1 de 8, #527)

**Spec :** `docs/superpowers/specs/2026-12-01-maison-accueil-design.md`

## Contraintes globales
Lecture seule ; données fictives ; aucune couleur écrite en dur ; Modern Web Guidance (grille de conteneur, `:focus-visible`, réduction de transparence et d’animation).

## Tâche 1 : résumés purs (test d’abord)
`test/maison-accueil.test.js` : `resumeAccueil()` couvre chargement (`undefined`), échec (`null`), vide et données ; `piecesAccueil()` ; `derniersEvenements()` ; `serieAccueil()` (7 jours, trous conservés). Puis `modules/maison/portail/maison-accueil.js`.

## Tâche 2 : rendu
`creerAccueil({ ouvrir, choisirPiece, icone })` dans le même module : bandeau, scènes (conteneur fourni par `maison.js`), pièces, énergie, activité ; `actualiser(donnees)` ne touche que les textes qui changent.

## Tâche 3 : branchement dans `maison.js`
Onglet « Accueil » en tête et par défaut (hors démonstration) ; lectures partagées (`recevoirActivite`, `recevoirAppareils`) pour que les onglets Activité et Appareils s’affichent immédiatement ; liste des caméras lue sous `cameras-nombre` ; scènes rendues dans les deux conteneurs ; `choisirPiece()` filtre Lumières.

## Tâche 4 : style
`web/public/maison.css` : capsules, blocs, pièces, mini-graphique ; seuils de conteneur ; rôles du socle seulement.

## Tâche 5 : test de rendu Chromium (échoue d’abord sur main)
`test/maison-accueil-rendu.test.js` : téléphone, iPad portrait et paysage, bureau ; clair et sombre ; 5 capsules avec état ; capsule Activité ouvre l’onglet ; pièce ouvre Lumières filtré ; aucun débordement ; aucun défilement hors téléphone ; cibles ≥ 44 px.

## Tâche 6 : vérifications
Suite Node complète (`--test-concurrency=4`, file lourde) ; tests de rendu Maison existants ; captures en artefact ; `MODULES_DESACTIVES=maison` sans effet sur le reste (aucun fichier du socle touché hors `maison.css`).
