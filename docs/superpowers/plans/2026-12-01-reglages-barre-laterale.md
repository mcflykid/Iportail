# Réglages — barre latérale (étape 1) Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** La barre latérale de la fenêtre Réglages (administration) suit la grammaire validée : carte Administrateur qui ouvre Compte et sécurité, « Pages privées » sous la carte, plus de « Se déconnecter » dans la barre, Activité visible, quatre groupes, pictogrammes uniques, flèches haut et bas.

**Architecture:** Changement limité à la présentation dans `web/admin/fenetre-reglages.js` (liste `SECTIONS`, `liste()`, `afficher()`), à `carteCompte` (`web/public/reglages-visiteur.js`, nouvelle option `ouvrir`) et aux feuilles CSS. Aucune route, aucun contrôle de session, aucun CSRF modifié. La fenêtre visiteur garde sa carte avec « Se déconnecter ».

**Tech Stack:** JavaScript navigateur sans dépendance, `node:test`, Chromium headless piloté par `outils/banc/chromium.mjs`.

**Spec:** `docs/superpowers/specs/2026-12-01-refonte-reglages-design.md`

## Global Constraints

- Aucune modification de `server/`, des routes, de la session ni du CSRF.
- Cibles tactiles ≥ 44 px ; la barre latérale ne défile pas à 1180 × 820, 820 × 1180 et 1440 × 900.
- Textes en français ; données fictives dans les tests.
- La fenêtre Réglages visiteur (`.fenetre-visiteur`) est inchangée.

## Review Focus

- Pages privées masquées : Journal disparaît de la barre (comportement actuel conservé) et la carte reste utilisable.
- Recherche « mot de passe » ou « sécurité » : Compte et sécurité reste trouvable alors qu’il n’a plus de ligne dans les groupes.
- Clavier : flèche bas depuis le champ de recherche atteint la carte, puis les rubriques ; flèches haut/bas bouclent sans quitter la barre.
- Texte agrandi (`--echelle-texte`) : les libellés longs (« Écran d’accueil », « Multitâche et fenêtres ») ne débordent pas.
- Déconnexion toujours possible : bouton « Se déconnecter » présent dans Compte et sécurité › Session.

---

### Task 1: Barre latérale réorganisée

**Files:**
- Modify: `web/admin/fenetre-reglages.js` (`TITRES.securite`, `TRACES`, `SECTIONS`, `liste()`, `afficher()`)
- Modify: `web/public/reglages-visiteur.js` (`carteCompte`)
- Modify: `web/admin/fenetre-reglages.css`
- Test: `test/reglages-barre-laterale.test.js`

**Interfaces:**
- Produces: `carteCompte({ nom, connecte, action, ouvrir, choisie })` — avec `connecte && ouvrir`, renvoie un `button.compte-portail` (`data-destination="securite"`, `aria-current="page"` si `choisie`) sans bouton de déconnexion ; sans `ouvrir`, comportement inchangé.
- Produces: `TITRES.securite === 'Compte et sécurité'`.

- [ ] **Step 1: Write the failing test** `test/reglages-barre-laterale.test.js` (Chromium, session réelle, page témoin qui charge `fenetre-reglages.js`) :
  - ordre des `#ios-groupes [data-destination]` = `general, accessibilite, apparence, accueil, multitache, recherche, notifications, activite, journal, apps, conteneurs` ;
  - aucun `.compte-deconnexion` dans `.ios-liste-col` ;
  - `.ios-liste-col button.compte-portail[data-destination="securite"]` ouvre « Compte et sécurité » et porte `aria-current="page"` ; « Se déconnecter » est dans `.ios-detail-contenu` ;
  - l’interrupteur « Pages privées » suit la carte ;
  - la recherche « mot de passe » propose `securite` ;
  - les pictogrammes des rubriques (couleur + tracé) sont tous différents ;
  - flèche bas depuis Notifications donne le focus à Activité ;
  - à 1180 × 820, 820 × 1180, 1440 × 900 : `scrollHeight <= clientHeight` pour `.ios-liste-col`.
- [ ] **Step 2: Run** `node --test test/reglages-barre-laterale.test.js` — attendu : échec sur l’ordre des rubriques.
- [ ] **Step 3: Implement** : `SECTIONS` (sécurité dans un groupe 1 non affiché hors recherche, Activité dans le groupe 3, Journal avec un pictogramme `liste`) ; `liste()` affiche le groupe 1 seulement pendant une recherche ; « Pages privées » quitte `liste()` pour suivre la carte ; carte via `carteCompte({ connecte: true, nom, ouvrir: () => aller('securite'), choisie })` ; gestion des flèches sur `#ios-groupes` et la carte ; CSS de la carte-bouton.
- [ ] **Step 4: Run** le test, puis `node --test test/deconnexion-reglages.test.js test/reglages-74.test.js` — attendu : succès.
- [ ] **Step 5: Run** la suite complète `sh /tmp/iportail-lourd.sh npm test` et la recette `test/reglages-110-rendu.mjs` (mise à jour si elle cherchait la déconnexion dans la barre).
- [ ] **Step 6: Captures** avant/après (3 formats, clair et sombre) et **commit** `feat(reglages): réorganise la barre latérale`.
