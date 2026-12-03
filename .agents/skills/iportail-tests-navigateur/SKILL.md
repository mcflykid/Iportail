---
name: iportail-tests-navigateur
description: Écrire, réparer et rejouer des tests d’interface Iportail avec Playwright, des recettes navigateur et des données fictives. Utiliser pour un défaut UI reproductible, une recette instable ou un parcours navigateur de régression.
---

# Tests navigateur Iportail

Utiliser ce skill pour créer ou réparer un test d’interface Playwright, une recette navigateur ou un parcours E2E.

## Procédure

1. Lire `AGENTS.md`, le ticket et [le guide de reprise](../../../docs/travail-et-reprise.md). Vérifier SHA, recettes, branches et tests déjà prévus.
2. Construire une fixture locale isolée avec des données fictives. Intercepter les services externes et répondre sur les routes réellement consommées. Ne pas contacter d’appareil.
3. Reproduire le défaut sur le SHA de départ depuis le point d’entrée normal de l’interface. Faire échouer une assertion précise avant de corriger.
4. Appliquer le correctif, garder les assertions existantes, puis rejouer la même reproduction. Vérifier le résultat visible et les états concernés, dont clavier et focus lorsqu’ils sont en jeu.

## Conventions du banc

- Réutiliser `outils/navigateur.mjs`, les fixtures et `outils/lancer-recettes.mjs`. Les recettes autonomes se lancent avec `node chemin/recette.mjs` ou `npm run recettes -- extrait`. Les tests Node ciblés se lancent avec `node --test chemin/test.test.js`.
- Appeler `exigerNavigateur` avant tout travail de recette. En mode normal, l’absence de navigateur échoue, sauf saut explicite `RECETTE_SANS_NAVIGATEUR=1` avec code 77. En qualification, `IPORTAIL_EXIGER_NAVIGATEUR=1` refuse ce saut. Aucun scénario non exécuté ne passe avec code zéro.
- Un filtre CLI doit trouver une recette pour chaque extrait fourni. Préserver la sélection normale et exclure les générateurs de pages manuels du lanceur.
- Préférer les locators accessibles et assertions auto-réessayées. Éviter délais fixes, sélecteurs de mise en page fragiles, assertions remplacées par des logs, `skip` de complaisance et timeouts élargis pour cacher un défaut.
- Un outil agent-browser peut aider à explorer une interface locale et à comprendre un parcours. La reproduction et les assertions de régression restent dans la recette Playwright du dépôt.

## Résultats

Rejouer les tests ciblés, puis les vérifications exigées par le ticket et `AGENTS.md`. Consigner SHA, commande, navigateur, résultats et limites. Distinguer fixture simulée, service réel et appareil physique. Garder données de production et captures personnelles hors du dépôt.

## Références

- [Règles Iportail](../../../AGENTS.md) · [Guide de reprise](../../../docs/travail-et-reprise.md)
- [Lanceur](../../../outils/lancer-recettes.mjs) · [Détection du navigateur](../../../outils/navigateur.mjs) · [Tests du lanceur](../../../test/navigateur-recettes.test.js)
- Playwright sur [isolation des contextes](https://playwright.dev/docs/browser-contexts), [API simulées](https://playwright.dev/docs/mock), [fixtures](https://playwright.dev/docs/test-fixtures) et [assertions](https://playwright.dev/docs/test-assertions).
