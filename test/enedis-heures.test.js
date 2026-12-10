// Regroupement par heure de la courbe de charge (#881), sur données fictives.
import assert from 'node:assert/strict';
import test from 'node:test';
import {
  comparerAvecVeille, consommationParHeure, dureeDuJour, heuresCreuses, pasDeLaCourbe, plagesCreuses, veilleDeLaCourbe,
} from '../web/public/enedis-heures-modele.js';

// Relevés datés de la fin du pas, de « pas » minutes à « 00:00 » ; `w(minuteDeFin)` donne la puissance.
const jour = (pas, w = () => 1000, sauf = () => false) => {
  const points = [];
  for (let m = pas; m <= 1440; m += pas) {
    const heure = `${String(Math.floor(m / 60) % 24).padStart(2, '0')}:${String(m % 60).padStart(2, '0')}`;
    if (!sauf(m)) points.push({ heure, w: w(m) });
  }
  return points;
};

test('une journée complète à la demi-heure donne 24 heures de 1 kWh', () => {
  const r = consommationParHeure(jour(30), 30);
  assert.equal(r.heures.length, 24);
  assert.ok(r.heures.every((h) => h.wh === 1000 && h.complete && h.releves === 2));
  assert.equal(r.totalWh, 24_000);
  assert.equal(r.jourComplet, true);
  assert.equal(r.heuresManquantes, 0);
});

test('la puissance moyenne est multipliée par la durée du pas : 2 kW pendant 30 min = 1 kWh', () => {
  const r = consommationParHeure([{ heure: '00:30', w: 2000 }, { heure: '01:00', w: 4000 }], 30);
  assert.equal(r.heures[0].wh, 3000);   // 1 000 + 2 000
  assert.equal(r.heures[0].complete, true);
});

test('le relevé « 00:00 » clôt la dernière heure du jour, pas la première', () => {
  const r = consommationParHeure([{ heure: '00:00', w: 600 }, { heure: '00:30', w: 800 }], 30);
  assert.equal(r.heures[23].wh, 300);
  assert.equal(r.heures[0].wh, 400);
});

test('pas de 10 et de 60 minutes', () => {
  const dix = consommationParHeure(jour(10, () => 6000), 10);
  assert.ok(dix.heures.every((h) => h.wh === 6000 && h.releves === 6 && h.complete));
  const soixante = consommationParHeure(jour(60, (m) => m), 60);
  assert.equal(soixante.heures[0].wh, 60);   // relevé de 01:00, puissance 60 W pendant 1 h
  assert.equal(soixante.heures[23].wh, 1440);   // relevé de 00:00 → 1440
  assert.ok(soixante.heures.every((h) => h.complete));
});

test('le pas est déduit des relevés quand il n\'est pas annoncé, et un pas inexploitable est refusé', () => {
  assert.equal(pasDeLaCourbe(jour(10), null), 10);
  assert.equal(pasDeLaCourbe([], undefined), 30);
  assert.equal(consommationParHeure(jour(30), 45), null);
  assert.equal(consommationParHeure(jour(30), 120), null);
  assert.equal(consommationParHeure(jour(30), 7), null);
});

test('des demi-heures manquantes laissent une heure partielle ou vide, sans rien inventer', () => {
  const r = consommationParHeure(jour(30, () => 1000, (m) => m === 90 || (m > 360 && m <= 420)), 30);
  assert.equal(r.heures[1].wh, 500);   // 01:00–02:00 : seule la 2e demi-heure existe (relevé de 02:00)
  assert.equal(r.heures[1].complete, false);
  assert.equal(r.heures[6].wh, null);   // 06:00–07:00 : aucun relevé
  assert.equal(r.heures[6].complete, false);
  assert.equal(r.heuresManquantes, 2);
  assert.equal(r.jourComplet, false);
  assert.equal(r.totalWh, 24_000 - 1000 - 500);
});

test('un jour incomplet (fin de journée absente) garde les heures mesurées et une pointe parmi les heures complètes', () => {
  const points = jour(30, (m) => (m === 600 || m === 570 ? 5000 : 1000)).filter((p) => p.heure < '12:00' && p.heure !== '00:00');
  const r = consommationParHeure(points, 30);
  assert.equal(r.heures.filter((h) => h.wh !== null).length, 12);
  assert.equal(r.heures.slice(12).every((h) => h.wh === null), true);
  assert.equal(r.heuresManquantes, 13);   // l’heure 11 n’a que son premier relevé, puis 12 h à 23 h absentes
  assert.deepEqual(r.pointe, { heure: 9, wh: 5000 });
  assert.equal(r.jourComplet, false);
});

test('aucune heure complète : pas de pointe ; aucun relevé : tout est vide', () => {
  const unSeul = consommationParHeure([{ heure: '10:30', w: 900 }], 30);
  assert.equal(unSeul.pointe, null);
  assert.equal(unSeul.heures[10].wh, 450);
  const vide = consommationParHeure([], 30);
  assert.equal(vide.totalWh, 0);
  assert.equal(vide.jourComplet, false);
  assert.equal(consommationParHeure(undefined, 30).heures.every((h) => h.wh === null), true);
});

test('valeurs non finies, négatives et horaires invalides sont ignorés', () => {
  const r = consommationParHeure([
    { heure: '00:30', w: Number.NaN }, { heure: '01:00', w: Infinity }, { heure: '01:30', w: -5 }, { heure: '02:00', w: '800' },
    { heure: '24:00', w: 100 }, { heure: '7h', w: 100 }, { heure: null, w: 100 }, null, { heure: '03:00', w: 1000 },
  ], 30);
  assert.equal(r.heures[0].wh, null);
  assert.equal(r.heures[1].wh, null);
  assert.equal(r.heures[2].wh, 500);
  assert.equal(r.totalWh, 500);
});

test('un horaire répété est compté une fois', () => {
  const r = consommationParHeure([{ heure: '00:30', w: 1000 }, { heure: '00:30', w: 1000 }, { heure: '01:00', w: 1000 }], 30);
  assert.equal(r.heures[0].wh, 1000);
  assert.equal(r.heures[0].releves, 2);
});

test('durée du jour : changements d\'heure européens', () => {
  assert.equal(dureeDuJour('2026-03-29'), 23);
  assert.equal(dureeDuJour('2026-10-25'), 25);
  assert.equal(dureeDuJour('2026-03-28'), 24);
  assert.equal(dureeDuJour('2026-10-24'), 24);
  assert.equal(dureeDuJour('2026-11-27'), 24);
  assert.equal(dureeDuJour(undefined), 24);
});

test('jour à 23 heures : l\'heure 2 n\'existe pas et n\'est pas comptée manquante', () => {
  const r = consommationParHeure(jour(30, () => 1000, (m) => m > 120 && m <= 180), 30, { date: '2026-03-29' });
  assert.equal(r.duree, 23);
  assert.equal(r.heures[2].wh, null);
  assert.equal(r.heures[2].attendus, 0);
  assert.equal(r.heuresManquantes, 0);
  assert.equal(r.jourComplet, true);
  assert.equal(r.totalWh, 23_000);
  // Le même relevé sans date de changement d'heure signalerait bien un trou.
  assert.equal(consommationParHeure(jour(30, () => 1000, (m) => m > 120 && m <= 180), 30).heuresManquantes, 1);
});

test('jour à 25 heures : l\'heure 2 compte deux passes additionnées', () => {
  const points = [...jour(30), { heure: '02:30', w: 1000 }, { heure: '03:00', w: 1000 }];
  const r = consommationParHeure(points, 30, { date: '2026-10-25' });
  assert.equal(r.duree, 25);
  assert.equal(r.heures[2].releves, 4);
  assert.equal(r.heures[2].wh, 2000);
  assert.equal(r.heures[2].complete, true);
  assert.equal(r.totalWh, 25_000);
  // Un jour ordinaire n'accepte pas les doublons.
  assert.equal(consommationParHeure(points, 30, { date: '2026-10-24' }).totalWh, 24_000);
  // Sans la passe supplémentaire, l'heure 2 reste incomplète le jour du changement.
  assert.equal(consommationParHeure(jour(30), 30, { date: '2026-10-25' }).heures[2].complete, false);
});

test('heures creuses : plages lisibles, passage de minuit et heures à demi creuses', () => {
  assert.deepEqual(plagesCreuses('HC (22H00-6H00)'), [[1320, 360]]);
  assert.deepEqual(plagesCreuses('1H30-7H30;12H30-14H30'), [[90, 450], [750, 870]]);
  assert.deepEqual(plagesCreuses('n’importe quoi'), []);
  assert.equal(heuresCreuses(null), null);
  assert.equal(heuresCreuses('abc'), null);
  const nuit = heuresCreuses('22H00-6H00');
  assert.deepEqual(nuit.map((c, h) => (c ? h : null)).filter((h) => h !== null), [0, 1, 2, 3, 4, 5, 22, 23]);
  const decalee = heuresCreuses('1H30-7H30');
  assert.equal(decalee[1], true);   // 30 minutes sur 60 : creuse
  assert.equal(decalee[7], true);
  assert.equal(decalee[8], false);
  assert.equal(decalee[0], false);
});

test('comparaison avec la veille : heures complètes communes seulement', () => {
  const aujourdhui = consommationParHeure(jour(30, () => 1200), 30);
  const veille = consommationParHeure(jour(30, () => 1000), 30);
  assert.deepEqual(comparerAvecVeille(aujourdhui, veille), { heuresCommunes: 24, ecartPourcent: 20 });
  const partiel = consommationParHeure(jour(30, () => 1200, (m) => m > 720), 30);
  assert.deepEqual(comparerAvecVeille(partiel, veille), { heuresCommunes: 12, ecartPourcent: 20 });
  assert.equal(comparerAvecVeille(aujourdhui, null), null);
  assert.equal(comparerAvecVeille(aujourdhui, consommationParHeure([], 30)), null);
});

test('la veille vient de « semaine » ; sans elle, rien n\'est inventé', () => {
  const donnees = { courbe: { date: '2026-11-27' }, semaine: [
    { date: '2026-11-25', points: jour(30, () => 500) }, { date: '2026-11-26', points: jour(30, () => 1000) },
    { date: '2026-11-27', points: jour(30, () => 1200) }] };
  assert.equal(veilleDeLaCourbe(donnees).totalWh, 24_000);
  assert.equal(veilleDeLaCourbe({ ...donnees, semaine: [donnees.semaine[2]] }), null);
  assert.equal(veilleDeLaCourbe({ courbe: { date: '2026-11-27' } }), null);
  assert.equal(veilleDeLaCourbe({ semaine: donnees.semaine }), null);
  assert.equal(veilleDeLaCourbe(null), null);
});
