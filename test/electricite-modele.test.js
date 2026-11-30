import assert from 'node:assert/strict';
import test from 'node:test';
import { anneeTempo, bilansTempo, courbesTempo, comparaisonAnnuelle, comparaisonMois, moisElectricite } from '../web/public/electricite-modele.js';
import { varianteWidget } from '../web/public/widgets-variantes.js';

const donnees = {
  jours: [
    { date: '2025-11-01', wh: 4000 }, { date: '2025-11-02', wh: 6000 },
    { date: '2026-11-01', wh: 5000 }, { date: '2026-11-02', wh: 7000 },
  ],
  repartition: {
    '2025-11-01': { hcWh: 1600, hpWh: 2400 }, '2025-11-02': { hcWh: 3000, hpWh: 3000 },
    '2026-11-01': { hcWh: 2500, hpWh: 2500 }, '2026-11-02': { hcWh: 3500, hpWh: 3500 },
  },
  cout: { historique: [
    { mois: '2025-11', energieTtc: 20, abonnementTtc: 15, totalTtc: 35 },
    { mois: '2026-11', energieTtc: 25, abonnementTtc: 16, totalTtc: 41 },
  ] },
};

test('le tableau mensuel additionne énergie, heures creuses et coût', () => {
  const mois = moisElectricite(donnees);
  assert.deepEqual(mois.map(({ mois: nom, wh, hcWh, hpWh, totalTtc }) => ({ nom, wh, hcWh, hpWh, totalTtc })), [
    { nom: '2025-11', wh: 10_000, hcWh: 4600, hpWh: 5400, totalTtc: 35 },
    { nom: '2026-11', wh: 12_000, hcWh: 6000, hpWh: 6000, totalTtc: 41 },
  ]);
});

test('la comparaison met ce mois face au même mois l’an dernier', () => {
  const comparaison = comparaisonMois(donnees, '2026-11-03');
  assert.equal(comparaison.courant.wh, 12_000);
  assert.equal(comparaison.precedent.wh, 10_000);
  assert.equal(comparaison.ecartPourcent, 20);
  assert.equal(comparaison.coutCourantTtc, 41);
});

test('la comparaison annuelle respecte les jours communs, les zéros et les mois absents', () => {
  const a = comparaisonAnnuelle([...donnees.jours, { date: '2025-11-03', wh: 7000 },
    { date: '2026-01-01', wh: 0 }, { date: '2025-01-01', wh: 22 },
    { date: '2025-02-02', wh: 50 }, { date: '2026-02-03', wh: 40 }]);
  assert.equal(a.annee, 2026);
  assert.equal(a.mois.length, 12);
  assert.deepEqual(a.mois[10], { numero: 11, courant: 12000, precedent: 10000, ecart: 2000, joursCommuns: 2 });
  assert.deepEqual(a.mois[0], { numero: 1, courant: 0, precedent: 22, ecart: -22, joursCommuns: 1 });
  assert.deepEqual(a.mois[1], { numero: 2, courant: 40, precedent: 50, ecart: null, joursCommuns: 0 });
  assert.deepEqual(a.mois[2], { numero: 3, courant: null, precedent: null, ecart: null, joursCommuns: 0 });
  assert.equal(comparaisonAnnuelle([]), null);
});

test('l’année Tempo commence en septembre et les courbes sont superposables', () => {
  assert.equal(anneeTempo('2026-08-31'), '2025-2026');
  assert.equal(anneeTempo('2026-09-01'), '2026-2027');
  const courbes = courbesTempo(donnees.jours);
  assert.deepEqual(courbes.map((courbe) => courbe.annee), ['2025-2026', '2026-2027']);
  assert.equal(courbes[0].points.find(({ jour }) => jour === 61).wh, 4000);
  assert.equal(courbes[1].points.find(({ jour }) => jour === 61).wh, 5000);
});

test('le bilan Tempo compare les mêmes dates dans les années successives', () => {
  const bilans = bilansTempo(courbesTempo([
    { date: '2023-09-01', wh: 4000 }, { date: '2024-02-29', wh: 6000 }, { date: '2024-03-01', wh: 3000 },
    { date: '2024-09-01', wh: 8000 }, { date: '2025-03-01', wh: 0 }, { date: '2025-03-02', wh: 6000 },
  ]));
  assert.equal(bilans[0].variation, null);
  assert.deepEqual(bilans[1], { annee: '2024-2025', wh: 14_000, debut: '2024-09-01', fin: '2025-03-02',
    joursCommuns: 2, variation: 1 / 7 });
});

test('les variantes électriques détaillées sont inscrites au catalogue', () => {
  for (const id of ['enedis-hchp', 'enedis-comparaison-12m', 'enedis-comparaison-mois', 'enedis-taxes']) {
    const variante = varianteWidget('prive-appareil', id);
    assert.equal(variante.appareil, 'enedis');
    assert.ok(variante.tailles.length > 0);
  }
});
