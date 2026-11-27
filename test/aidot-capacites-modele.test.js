import test from 'node:test';
import assert from 'node:assert/strict';
import { capacitesAiDot } from '../server/prive/sources/aidot-capacites.js';

test('la description AiDot emploie les modes RGBW et blanc et les limites Kelvin du modèle', () => {
  const rgbw = capacitesAiDot({ info: { enable_rgbw: true, cct_min: 2700, cct_max: 6200 } });
  assert.deepEqual(rgbw, { capacites: { luminosite: true, blanc: true, couleur: true }, kelvin: { min: 2700, max: 6200 } });
  const blanc = capacitesAiDot({ info: { enable_cct: true, enable_rgbw: false } });
  assert.equal(blanc.capacites.blanc, true);
  assert.equal(blanc.capacites.couleur, false);
  assert.equal(capacitesAiDot({}).capacites.couleur, false);
});
