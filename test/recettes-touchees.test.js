import assert from 'node:assert/strict';
import test from 'node:test';
import { recettesTouchees } from '../outils/recettes-touchees.mjs';

// #748 : la CI d’une PR doit lancer les recettes du module modifié, pas seulement une liste fixe.
const recettes = ['test/actualites-lu-navigateur.mjs', 'test/actualites-reglages-navigateur.mjs', 'test/meteo-vigilance-widget-rendu.mjs',
  'test/widgets-services-rendu.mjs', 'modules/atelier3d/tests/atelier3d-rendu.mjs'];

test('un fichier de module sélectionne les recettes de ce module', () => {
  assert.deepEqual(recettesTouchees(['modules/actualites/portail/actualites.js'], recettes),
    ['test/actualites-lu-navigateur.mjs', 'test/actualites-reglages-navigateur.mjs']);
  assert.deepEqual(recettesTouchees(['modules/atelier3d/serveur/index.js'], recettes), ['modules/atelier3d/tests/atelier3d-rendu.mjs']);
});

test('une recette modifiée est lancée, un fichier commun seul n’en ajoute aucune', () => {
  assert.deepEqual(recettesTouchees(['test/widgets-services-rendu.mjs', 'README.md'], recettes), ['test/widgets-services-rendu.mjs']);
  assert.deepEqual(recettesTouchees(['web/public/style.css', 'docs/index.md'], recettes), []);
  // Un préfixe ne suffit pas : « meteo » ne sélectionne pas « meteorologie-… » ni l’inverse.
  assert.deepEqual(recettesTouchees(['modules/meteorologie/module.mjs'], recettes), []);
});
