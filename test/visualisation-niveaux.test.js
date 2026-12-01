// Niveaux des ratios du socle de visualisation : seuils vers le haut (occupation d’un volume) ou vers le bas (encre restante).
import assert from 'node:assert/strict';
import test from 'node:test';
import { niveauRatio } from '../web/public/visualisation.js';

test('seuils vers le haut : un volume plein est à surveiller puis critique', () => {
  const seuils = { attention: 0.8, critique: 0.9 };
  assert.equal(niveauRatio(0.4, seuils), 'normal');
  assert.equal(niveauRatio(0.8, seuils), 'attention');
  assert.equal(niveauRatio(0.92, seuils), 'critique');
});

test('seuils vers le bas : une cartouche presque vide est à surveiller puis critique', () => {
  const seuils = { attention: 0.15, critique: 0.05, sens: 'bas' };
  assert.equal(niveauRatio(0.64, seuils), 'normal');
  assert.equal(niveauRatio(0.15, seuils), 'attention');
  assert.equal(niveauRatio(0.12, seuils), 'attention');
  assert.equal(niveauRatio(0.05, seuils), 'critique');
  assert.equal(niveauRatio(0, seuils), 'critique');
});
