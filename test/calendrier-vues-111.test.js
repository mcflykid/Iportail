import { chargerInterface } from './charger-interface.mjs';
import assert from 'node:assert/strict';
import test from 'node:test';

const calendrier = await chargerInterface('calendrier', 'calendrier.js');

test('les flèches du calendrier avancent selon la vue et respectent les fins de mois', () => {
  const avancer = calendrier.decalerPeriodeCalendrier;
  assert.equal(avancer('2024-02-29', 'Jour', 1), '2024-03-01');
  assert.equal(avancer('2024-02-29', 'Semaine', -1), '2024-02-22');
  assert.equal(avancer('2024-03-31', 'Mois', -1), '2024-02-29');
  assert.equal(avancer('2024-02-29', 'Année', 1), '2025-02-28');
});

test('la recherche combine les mots du titre et du détail sans tenir compte des accents', () => {
  const cible = { titre: 'Été à Paris', detail: 'Épisode spécial' };
  const autre = { titre: 'Printemps à Paris' };
  assert.deepEqual(calendrier.chercherSortiesCalendrier([cible, autre], '  SPECIAL   ete '), [cible]);
  assert.deepEqual(calendrier.chercherSortiesCalendrier([cible, autre], 'Paris'), [cible, autre]);
  assert.deepEqual(calendrier.chercherSortiesCalendrier([cible, autre], '   '), []);
});
