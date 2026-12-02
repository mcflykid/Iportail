# Réglages — Général (étape 3b) Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:executing-plans to implement this plan task-by-task.

**Goal:** Général tient sur un panneau sans sous-page d’une ligne : portail, langue et région, réinitialisation.

**Architecture:** `general()` (`web/admin/fenetre-reglages.js`) assemble `groupesInformations()`, `groupeLangue()` et `groupeReinitialiser()`, issus des anciennes pages ; `ANCIENNES_PAGES` redirige `informations`, `langue`, `reinitialisation` vers Général et `ouvrir()` ouvre alors le détail (téléphone compris) ; Mentions légales et Crédits ont Général pour parent ; `lireInformations()` redessine Général. Aucune route, session ni CSRF modifié.

**Spec:** `docs/superpowers/specs/2026-12-01-refonte-reglages-design.md`

## Review Focus
- Informations indisponibles (erreur serveur) : le groupe Portail le dit, la langue reste réglable.
- Ancien lien direct sur téléphone : il montre Général, pas la liste des rubriques.
- Retour depuis Mentions légales : focus sur le lien d’origine.

### Task 1
- [ ] Test `test/reglages-general.test.js` : contenu, plus de liens vers les anciennes sous-pages, exemple en une phrase, Mentions légales → Retour (« Retour à Général », focus), anciens liens (tablette et téléphone), aucun défilement aux 3 formats en clair et en sombre. Le voir échouer.
- [ ] Implémenter, suite complète, recette `reglages-110-rendu.mjs` avec navigateur, captures en artefact, commit `feat(reglages): rassemble Général sur un panneau`.
