import test from 'node:test';
import assert from 'node:assert/strict';
import { debit, drapeau, duree, memoriserDebits, octets } from '../portail/airvpn-modele.js';

test('les durées et volumes distinguent zéro et donnée absente', () => {
  assert.equal(duree(null, 10_000), 'Indisponible');
  assert.equal(duree(11, 10_000), 'Indisponible');
  assert.equal(duree(10, 10_000), '0 s');
  assert.equal(duree(1, 3_728_000), '1 h 2 min 7 s');
  assert.equal(octets(null), 'Indisponible');
  assert.equal(octets(0), '0 o');
  assert.equal(octets(2_100_000_000), '2,1 Go');
});

test('les débits conservent leurs unités et le drapeau suit le code pays', () => {
  assert.equal(debit(20_000), '20 Ko/s');
  assert.equal(debit(0), '0 o/s');
  assert.equal(debit(null), 'Indisponible');
  assert.equal(drapeau('nl'), '🇳🇱');
  assert.equal(drapeau('invalide'), '');
});

test('la mémoire des débits se borne, garde les trous et repart avec un autre appareil', () => {
  let h = memoriserDebits(undefined, { debitEnvoi: 20_000, debitReception: 1_450_000 }, 'Routeur Exemple');
  h = memoriserDebits(h, { debitEnvoi: null, debitReception: 9 }, 'Routeur Exemple');
  assert.equal(h.appareil, 'Routeur Exemple');
  assert.deepEqual(h.envoi, [20_000, null]);
  assert.deepEqual(h.reception, [1_450_000, 9]);
  for (let i = 0; i < 200; i++) h = memoriserDebits(h, { debitEnvoi: i, debitReception: i }, 'Routeur Exemple');
  assert.equal(h.envoi.length, 120);
  assert.equal(h.envoi.at(-1), 199);
  h = memoriserDebits(h, { debitEnvoi: 5, debitReception: 6 }, 'Autre appareil');
  assert.deepEqual([h.appareil, h.envoi, h.reception], ['Autre appareil', [5], [6]]);
  // Sans session suivie, rien n’est mémorisé : la courbe ne mélange pas deux sessions.
  assert.deepEqual(memoriserDebits(h, null, null).envoi, []);
  assert.deepEqual(memoriserDebits(h, { debitEnvoi: -1, debitReception: 1.5 }, 'Autre appareil').envoi.at(-1), null);
});
