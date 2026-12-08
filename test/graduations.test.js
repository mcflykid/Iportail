import test from 'node:test';
import assert from 'node:assert/strict';
import { graduations } from '../web/public/graduations.js';

test('les graduations des graphiques sont rondes et encadrent les mesures (#820)', () => {
  assert.deepEqual(graduations(39, 102, '°C'), [110, 70, 30]);
  assert.deepEqual(graduations(44, 46, '°C'), [46, 45, 44]);
  assert.deepEqual(graduations(47, 47, '°C'), [48, 47, 46]);
  for (const [min, max, unite] of [[-5, 3, '°C'], [0, 100, '%'], [97, 99.5, '%'], [0, 1300, 'tr/min'], [0.02, 0.07, ''], [0, 0, '']]) {
    const [haut, milieu, bas] = graduations(min, max, unite);
    assert.ok(bas <= min && haut >= max && bas < milieu && milieu < haut, `${min}–${max} ${unite}`);
    if (unite === '%') assert.ok(bas >= 0 && haut <= 100);
    if (unite !== '°C') assert.ok(bas >= 0);
  }
});
