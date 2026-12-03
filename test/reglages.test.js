import { test } from 'node:test';
import assert from 'node:assert/strict';
import { correspondRecherche, groupesAlphabetiques, valeursCategories } from '../web/admin/reglages-modele.js';

test('la recherche retrouve une catégorie ou un réglage sans dépendre des accents et de l’ordre des mots', () => {
  assert.ok(correspondRecherche('soleil options', 'Options d’apparence', 'horaires et lever du soleil'));
  assert.ok(correspondRecherche('REDUIRE animation', 'Réduire les animations'));
  assert.ok(!correspondRecherche('reseau', 'Dock', 'Taille du dock'));
  assert.ok(correspondRecherche('pages privees', 'Pages privées'));
});

test('les valeurs de navigation sont formées à partir de la disposition actuelle', () => {
  const d = { reglages: { apparence: 'automatique', dock: { taille: 'grand' } }, pages: [{}, {}], apps: { une: {}, deux: {} } };
  const valeurs = valeursCategories(d, 9, true);
  assert.deepEqual(valeurs, { apparence: 'Sombre · Auto', pages: '2', accueil: 'Grand', apps: '2', conteneurs: '9' });
  assert.ok(correspondRecherche('dock grand', 'Écran d’accueil et Dock', valeurs.accueil));
});

test('le regroupement des listes conserve les initiales accentuées et les entrées numériques', () => {
  const d = ['Zot', 'Étape 10', 'Bureau', '9-test', 'Étage', 'Étape 2'];
  assert.deepEqual(groupesAlphabetiques(d, (v) => v), [
    ['#', ['9-test']], ['B', ['Bureau']], ['E', ['Étage', 'Étape 2', 'Étape 10']], ['Z', ['Zot']],
  ]);
});
