import test from 'node:test';
import assert from 'node:assert/strict';
import { bilanCompteur, periodeCompteur } from '../modules/maison/portail/maison-bilan-electricite.js';

const jours = [
  { date: '2026-01-01', wh: 1000 }, { date: '2026-01-03', wh: 9000 },
  { date: '2026-02-01', wh: 2000 }, { date: '2026-02-02', wh: 0 },
];

test('Le bilan garde le zéro, et compare le mois sur les mêmes jours relevés', () => {
  const b = bilanCompteur(jours, '2026-02-03');
  assert.equal(b.aujourdhui, null);
  assert.equal(b.hier, 0);
  assert.deepEqual(b.mois, { wh: 2000, nombre: 2, comparable: 1, ecart: 1000, variation: 1 });
  assert.equal(bilanCompteur(jours, '2026-03-01').mois.wh, null);
});

test('Les périodes restent datées en présence de trous et traversent un changement de mois', () => {
  assert.deepEqual(periodeCompteur(jours, '2026-02-03', 'jour'), [{ date: '2026-02-02', wh: 0, nombre: 1 }]);
  assert.deepEqual(periodeCompteur(jours, '2026-02-03', 'semaine').slice(-3), [
    { date: '2026-01-31', wh: null, nombre: 0 }, { date: '2026-02-01', wh: 2000, nombre: 1 },
    { date: '2026-02-02', wh: 0, nombre: 1 },
  ]);
  assert.equal(periodeCompteur(jours, '2026-02-03', 'mois').length, 30);
  assert.deepEqual(periodeCompteur(jours, '2026-02-03', 'annuel').slice(-2), [
    { date: '2026-01', wh: 10000, nombre: 2 }, { date: '2026-02', wh: 2000, nombre: 2 },
  ]);
});
