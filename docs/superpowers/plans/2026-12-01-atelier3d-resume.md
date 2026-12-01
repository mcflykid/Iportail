# Résumé de l’Atelier 3D en tableau de bord : plan (étape 1 de #438)

**Spec :** `docs/superpowers/specs/2026-12-01-atelier3d-resume-design.md`

## Contraintes globales
Présentation seule (`portail/atelier3d.js`, `portail/atelier3d.css`) ; mêmes noms accessibles pour les cartes et les mesures ; données fictives ; aucune écriture pendant les tests.

## Points de vigilance
- Le focus posé sur une commande, la caméra ou le journal ne doit pas sauter à l’actualisation (20 s) : ces éléments ne sont jamais reconstruits.
- Le portail applique un zoom global (base 1280 × 800) : les seuils sont en px CSS.
- Une pastille CSS ne doit pas modifier le nom accessible d’une carte.

## Tâche 1 : test de rendu (échoue d’abord)
`modules/atelier3d/tests/resume-rendu.test.js` et `donnees-resume.mjs` : 4 formats × clair/sombre × avec/sans alerte ; bandeau avant la grille, progression 47, « Mettre en pause » visible, tuile caméra, 3 zones, provenances présentes mais masquées, aucun débordement ; aucun défilement vertical hors téléphone ; 3, 2 ou 1 colonnes.

## Tâche 2 : structure
`infosImpression()` et `carteChronologie()` remplacent `carteImpressionActive()` ; `carteMachine()` garde buse, plateau et consignes. Zones persistantes : bandeau (infos + commandes), colonne caméra (tuile, chronologie, courbes, journal, pied), colonnes Kobra et ACE.

## Tâche 3 : feuille de style
Requêtes de conteneur sur `#atelier3d-suivi`, tuiles libellé/valeur, alertes en une ligne, bouton « Provenance » (`aria-pressed`).

## Tâche 4 : recette existante
`reglages-rendu.mjs` cherche les cartes par leur nom et toute la vue Résumé ; Chromium et WebKit.
