import test from 'node:test';
import assert from 'node:assert/strict';
import { duree, octets } from '../portail/airvpn-modele.js';

test('les durées et volumes distinguent zéro et donnée absente', () => {
  assert.equal(duree(null, 10_000), 'Indisponible');
  assert.equal(duree(11, 10_000), 'Indisponible');
  assert.equal(duree(10, 10_000), '0 s');
  assert.equal(duree(1, 3_728_000), '1 h 2 min 7 s');
  assert.equal(octets(null), 'Indisponible');
  assert.equal(octets(0), '0 o');
  assert.equal(octets(2_100_000_000), '2,1 Go');
});
