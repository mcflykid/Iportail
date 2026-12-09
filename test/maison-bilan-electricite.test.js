import test from 'node:test';
import assert from 'node:assert/strict';
import { bilanCompteur, ecartPeriode, periodeCompteur } from '../modules/maison/portail/maison-bilan-electricite.js';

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

test('L’écart compare chaque jour à celui de la semaine précédente, même si la veille de la période manque', () => {
  const jour = (n) => `2026-03-${String(n).padStart(2, '0')}`;
  // Du 1er au 14 mars sauf le 7 : le 14 vaut 2000 Wh, tous les autres 1000 Wh.
  const releves = Array.from({ length: 14 }, (_, i) => ({ date: jour(i + 1), wh: i === 13 ? 2000 : 1000 })).filter((r) => r.date !== jour(7));
  releves.find((r) => r.date === jour(1)).wh = 4000;
  const serie = periodeCompteur(releves, jour(14), 'semaine');
  // Jours communs : 8 au 13 face au 1er au 6 (le 14 n’a pas de vis-à-vis).
  assert.equal(ecartPeriode(releves, serie, 'semaine'), 6000 / 9000 - 1);
  assert.equal(ecartPeriode(releves, serie, 'annuel'), null);
});
