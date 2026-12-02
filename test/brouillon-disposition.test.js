import assert from 'node:assert/strict';
import test from 'node:test';
import { fusionnerBrouillon } from '../web/admin/brouillon-disposition.js';

test('la reprise conserve le réglage saisi, la page et la révision du brouillon', () => {
  const base = { rev: 5, reglages: { etiquettes: true, apparence: 'clair' }, pages: ['accueil'] };
  const courant = { ...base, reglages: { ...base.reglages, etiquettes: false } };
  const brouillon = { rev: 4, reglages: { ...base.reglages, apparence: 'sombre' }, pages: ['accueil', 'recette'] };
  assert.deepEqual(fusionnerBrouillon(base, courant, brouillon), {
    rev: 4, reglages: { etiquettes: false, apparence: 'sombre' }, pages: ['accueil', 'recette'],
  });
  assert.equal(base.reglages.etiquettes, true);
  assert.equal(brouillon.reglages.etiquettes, true);
});

test('la reprise laisse intacts deux changements incompatibles de l’ordre des pages', () => {
  const base = { pages: ['a', 'b', 'c'] };
  const courant = { pages: ['b', 'a', 'c'] };
  const brouillon = { pages: ['a', 'c', 'b'] };
  assert.equal(fusionnerBrouillon(base, courant, brouillon), null);
  assert.deepEqual(courant.pages, ['b', 'a', 'c']);
  assert.deepEqual(brouillon.pages, ['a', 'c', 'b']);
});
