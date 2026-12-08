import test from 'node:test';
import assert from 'node:assert/strict';
import { RELEVES_MAX, memoriserReleve, projeterReleves } from '../releves.mjs';

const origine = 1_800_000_020_000;
const minute = 60_000;
const valeurs = (reception, envoi, charge) => ({ reception, envoi, charge });

test('un relevé par minute : doublon ignoré, valeur absente jamais inventée, autre appareil repart à vide', () => {
  let h = memoriserReleve(undefined, 'a', origine, valeurs(1_000, 100, 38));
  assert.equal(memoriserReleve(h, 'a', origine + 10_000, valeurs(9, 9, 9)), h);
  h = memoriserReleve(h, 'a', origine + 10 * minute, valeurs(null, -1, 1.5));
  assert.deepEqual(h.reception, [1_000, ...Array(10).fill(null)]);
  assert.deepEqual(h.charge, [38, ...Array(10).fill(null)]);
  h = memoriserReleve(h, 'b', origine, valeurs(5, 6, 7));
  assert.deepEqual([h.cle, h.reception, h.envoi, h.charge], ['b', [5], [6], [7]]);
  assert.equal(memoriserReleve(h, null, origine + minute, valeurs(1, 1, 1)), h);
  assert.equal(memoriserReleve(h, 'b', null, valeurs(1, 1, 1)), h);
});

test('un écart de trois minutes au plus est comblé en ligne droite, un trou plus long reste visible', () => {
  let h = memoriserReleve(undefined, 'a', origine, valeurs(1_000, 100, 10));
  h = memoriserReleve(h, 'a', origine + 3 * minute, valeurs(4_000, 400, 40));
  assert.deepEqual(h.reception, [1_000, 2_000, 3_000, 4_000]);
  assert.deepEqual(h.charge, [10, 20, 30, 40]);
  h = memoriserReleve(h, 'a', origine + 7 * minute, valeurs(4_000, 400, 40));
  assert.deepEqual(h.envoi.slice(4), [null, null, null, 400]);
});

test('la projection couvre toujours une heure et se termine à la minute courante', () => {
  assert.deepEqual(projeterReleves(undefined, origine).charge, Array(RELEVES_MAX).fill(null));
  let h;
  for (let i = 0; i < 90; i++) h = memoriserReleve(h, 'a', origine + i * minute, valeurs(i, i, i % 101));
  const pleine = projeterReleves(h, origine + 89 * minute);
  assert.equal(pleine.reception.length, RELEVES_MAX);
  assert.deepEqual([pleine.reception[0], pleine.reception.at(-1)], [30, 89]);
  // Collecte interrompue cinq minutes : le dernier relevé recule, le bord droit reste vide.
  const enRetard = projeterReleves(h, origine + 94 * minute);
  assert.deepEqual(enRetard.envoi.slice(-6), [89, null, null, null, null, null]);
  assert.deepEqual(projeterReleves(h, origine + 200 * minute).envoi, Array(RELEVES_MAX).fill(null));
});
