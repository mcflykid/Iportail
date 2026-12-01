# Réglages — panneaux en colonnes (étape 2) Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:executing-plans to implement this plan task-by-task.

**Goal:** Les panneaux de Réglages faits de listes groupées tiennent sans défiler sur iPad paysage et bureau : deux colonnes à partir de 760 px utiles, en-tête compact au niveau 1, pastilles « Cet appareil » et « Géré par le serveur ».

**Architecture:** `.ios-detail-col` devient un conteneur (`container: detail / inline-size`) ; les panneaux listés dans `EN_COLONNES` (`web/admin/fenetre-reglages.js`) reçoivent la classe `colonnes` (CSS `columns: 2`, `break-inside: avoid`, en-tête en `column-span: all`). Pastilles : helpers `pastilleAppareil()`, `pastilleGeree(raison)`, `avecPastille(groupe, pastille)`. Aucune route, session ni CSRF modifié.

**Spec:** `docs/superpowers/specs/2026-12-01-refonte-reglages-design.md`

## Global Constraints
- Jetons du socle seulement (`test/jetons.test.js`) ; cibles ≥ 44 px ; captures hors du dépôt (artefacts).

## Review Focus
- Groupe masqué (coffre en mode local) : ne compte pas comme colonne et ne crée pas de trou.
- iPad portrait (une colonne) : aucun panneau ne défile davantage qu’avant.
- Texte agrandi : les pastilles passent à la ligne sans couvrir les commandes.

### Task 1: Colonnes, en-tête compact, pastilles
- [ ] Test `test/reglages-panneaux.test.js` (harnais `test/temoin-reglages.mjs`) : 2 colonnes à 1180 × 820 et 1440 × 900, 1 à 820 × 1180 ; Compte et sécurité, Apparence et Informations sans défilement en paysage ; en-tête ≤ 80 px sur toute la largeur ; « Cet appareil » sur Zoom de l’écran, Ouverture des apps, Widgets ; « Géré par le serveur » sur Durée de la session avec sa raison. Le voir échouer.
- [ ] Implémenter, le voir passer, suite complète, captures avant/après en artefact, commit `feat(reglages): range les panneaux en colonnes`.
