# Réglages — Accessibilité et Apparence (étape 3a) Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:executing-plans to implement this plan task-by-task.

**Goal:** Plus de doublon ni de sous-page d’une ligne dans Accessibilité et Apparence ; style des icônes dans Apparence (décision 4 du propriétaire) ; zoom dans Accessibilité.

**Architecture:** `accessibilite()` et `apparence()` (`web/admin/fenetre-reglages.js`) intègrent le contenu de `texte()`, `animation()`, `verre()` et `programmation()`, supprimés ; `ANCIENNES_PAGES` redirige les anciens identifiants (ouvrir, aller, recherche) vers leur rubrique ; `reglagesIcones()` passe d’`accueil()` à `apparence()`. Aucune route, session ni CSRF modifié.

**Spec:** `docs/superpowers/specs/2026-12-01-refonte-reglages-design.md`

## Review Focus
- Liens directs anciens (`ouvrir('texte')`, recherche « Verre ») : ils ouvrent la bonne rubrique.
- Apparence automatique désactivée : le programme et les horaires ne s’affichent pas.
- iPad portrait : Apparence tient sans défiler (aperçus réduits, styles d’icônes sur une ligne).

### Task 1
- [ ] Test `test/reglages-accessibilite-apparence.test.js` : contenu des deux rubriques, plus de doublon ni de lien vers les anciennes sous-pages, programme automatique sur place, style des icônes hors d’Écran d’accueil, anciens liens redirigés, aucun défilement aux 3 formats en clair et en sombre. Le voir échouer.
- [ ] Implémenter, le voir passer, suite complète, captures en artefact, commit `feat(reglages): regroupe Accessibilité et Apparence`.
