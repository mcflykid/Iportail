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

test('la mémoire des débits respecte les créneaux, déduplique et repart avec un autre appareil', () => {
  const origine = 1_800_000_000_000;
  const appareil = 'Routeur Exemple';
  const session = { debitEnvoi: 20_000, debitReception: 1_450_000 };
  let h = memoriserDebits(undefined, session, appareil, origine);
  assert.equal(memoriserDebits(h, session, appareil, origine), h);
  h = memoriserDebits(h, { debitEnvoi: null, debitReception: 9 }, appareil, origine + 10 * 60_000);
  assert.equal(h.appareil, appareil);
  assert.deepEqual(h.envoi, [20_000, ...Array(20).fill(null)]);
  assert.deepEqual(h.reception, [1_450_000, ...Array(19).fill(null), 9]);
  h = memoriserDebits(h, session, appareil, origine + 24 * 60 * 60_000);
  assert.deepEqual(h.envoi, [...Array(119).fill(null), 20_000]);
  h = memoriserDebits(h, { debitEnvoi: 5, debitReception: 6 }, 'Autre appareil', origine);
  assert.deepEqual([h.appareil, h.envoi, h.reception], ['Autre appareil', [5], [6]]);
  assert.deepEqual(memoriserDebits(h, null, null, null).envoi, []);
  assert.deepEqual(memoriserDebits(h, session, appareil, null).envoi, []);
  h = memoriserDebits(h, { debitEnvoi: -1, debitReception: 1.5 }, 'Autre appareil', origine + 60_000);
  assert.equal(h.envoi.at(-1), null);
  assert.equal(h.reception.at(-1), null);
});

test('des relevés espacés d’une minute forment une courbe continue, un long trou reste visible', () => {
  const origine = 1_800_000_000_000;
  const appareil = 'Routeur Exemple';
  let h = memoriserDebits(undefined, { debitEnvoi: 100, debitReception: 1_000 }, appareil, origine);
  // Le compte AirVPN change toutes les 60 à 90 s : sans comblement, un trou séparait chaque relevé (aucun trait).
  h = memoriserDebits(h, { debitEnvoi: 300, debitReception: 1_000 }, appareil, origine + 60_000);
  h = memoriserDebits(h, { debitEnvoi: 600, debitReception: 4_000 }, appareil, origine + 150_000);
  assert.deepEqual(h.envoi, [100, 200, 300, 400, 500, 600]);
  assert.deepEqual(h.reception, [1_000, 1_000, 1_000, 2_000, 3_000, 4_000]);
  h = memoriserDebits(h, { debitEnvoi: 600, debitReception: 4_000 }, appareil, origine + 150_000 + 5 * 60_000);
  assert.deepEqual(h.envoi.slice(6), [...Array(9).fill(null), 600]);
  // Une valeur inconnue n’est jamais inventée.
  h = memoriserDebits(h, { debitEnvoi: null, debitReception: 4_000 }, appareil, origine + 150_000 + 6 * 60_000);
  assert.deepEqual(h.envoi.slice(-2), [null, null]);
});
