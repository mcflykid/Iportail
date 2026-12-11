import assert from 'node:assert/strict';
import test from 'node:test';
import { calculerCout, creerEnedis, fusionnerCourbesEnedis, presenterEnedis } from '../server/prive/sources/enedis.js';

import { consommationParHeure } from '../web/public/enedis-heures-modele.js';
import { casCollecteEnedis, creerLecteurEnedisFictif } from './exemples/enedis-detail.mjs';

const PDL = '12345678901234';
const json = (corps) => new Response(JSON.stringify(corps), { headers: { 'Content-Type': 'application/json' } });
const mesure = (date, value) => ({ date, value: String(value) });

test('lecture enrichie v2 : trois ans de jours, courbe par semaines et puissance maximale', async () => {
  const appels = [];
  const appeler = async (url, options) => {
    appels.push({ url, options });
    if (url.pathname === '/api/accounts/token') return json({ access_token: 'jeton-local-de-test', expires_in: 3600 });
    if (url.pathname.startsWith('/api/enedis/consumption/daily/')) {
      return json({ success: true, data: { meter_reading: { reading_type: { unit: 'Wh' }, interval_reading: [
        mesure('2023-11-26', 7000), mesure('2024-11-26', 8000), mesure('2025-11-26', 9000), mesure('2026-11-26', 10000),
      ] } } });
    }
    if (url.pathname.startsWith('/api/enedis/consumption/detail/')) {
      return json({ success: true, data: { meter_reading: { reading_type: { unit: 'W', interval_length: 'PT30M' }, interval_reading: [
        mesure('2026-11-26 23:00:00', 800), mesure('2026-11-26 23:30:00', 900), mesure('2026-11-27 00:00:00', 1200),
      ] } } });
    }
    if (url.pathname.startsWith('/api/enedis/power/')) {
      return json({ success: true, data: { meter_reading: { reading_type: { unit: 'VA' }, interval_reading: [
        mesure('2026-11-25', 4200), mesure('2026-11-26', 5100),
      ] } } });
    }
    if (url.pathname.startsWith('/api/enedis/contract/')) {
      return json({ success: true, data: { usage_points: [{ contracts: {
        subscribed_power: 6000, offpeak_hours: 'HC (22H00-6H00)', contract_type: 'BASE',
      } }] } });
    }
    throw new Error(`Route inattendue ${url.pathname}`);
  };
  const maintenant = Date.parse('2026-11-27T12:00:00Z');
  const lire = creerEnedis({
    ENEDIS_PDL: PDL,
    MYELECTRICALDATA_CLIENT_ID: 'identifiant-client-test',
    MYELECTRICALDATA_CLIENT_SECRET: 'secret-local-test-abcdefghijkl',
  }, { appeler, horloge: () => maintenant });

  const donnees = await lire();
  const datesDemandees = appels.filter(({ url }) => url.pathname.startsWith('/api/enedis/'));
  assert.ok(donnees.jours.some((jour) => jour.date === '2023-11-26'), 'l’historique conserve trois ans');
  assert.equal(donnees.puissanceMax.va, 5100);
  assert.equal(donnees.contrat.puissance, '6 kVA');
  assert.equal(donnees.courbe.intervalleMinutes, 30);
  assert.ok(datesDemandees.some(({ url }) => url.pathname.startsWith('/api/enedis/power/')));
  assert.ok(datesDemandees.some(({ url }) => url.pathname.startsWith('/api/enedis/consumption/detail/')));
  const detail = datesDemandees.find(({ url }) => url.pathname.startsWith('/api/enedis/consumption/detail/')).url;
  // Comme le client officiel MyElectricalData : toujours le cache de la passerelle, 7 jours au plus par appel.
  assert.equal(detail.searchParams.get('use_cache'), 'true');
  assert.equal(detail.searchParams.get('start'), '2026-11-20');
  assert.ok(datesDemandees.filter(({ url }) => url.pathname.includes('/consumption/detail/')).length > 1,
    'le premier chargement remonte aussi l’historique');
  assert.equal(detail.searchParams.get('end'), '2026-11-27');
  assert.ok(Number.isFinite(Date.parse(detail.searchParams.get('start') + 'T00:00:00Z')));
  assert.ok(!JSON.stringify(donnees).includes(PDL), 'le PDL ne sort pas de la source privée');
  assert.ok(!JSON.stringify(donnees).includes('identifiant-client-test'), 'le client id ne sort pas de la source privée');
  assert.ok(!JSON.stringify(donnees).includes('secret-local-test'), 'le secret ne sort pas de la source privée');
});

test('le diagnostic de la courbe détaillée conserve le quotidien et filtre les détails du fournisseur', async (t) => {
  for (const { nom, statut, points, journalAttendu } of casCollecteEnedis) await t.test(nom, async () => {
    const journal = [];
    const lire = creerLecteurEnedisFictif({ statut, points }, (ligne) => journal.push(ligne));
    const donnees = await lire();
    assert.deepEqual(donnees.jours, [{ date: '2026-11-26', wh: 10000 }]);
    assert.equal(donnees.alerte, null);
    assert.equal(donnees.courbe?.points.length ?? 0, points.length);
    assert.deepEqual(journal, journalAttendu);
  });
});

test('coûts historiques : tableau mensuel avec consommation, répartition et abonnement', () => {
  const result = calculerCout([
    { date: '2026-10-31', wh: 10_000 },
    { date: '2026-11-01', wh: 12_000 },
    { date: '2026-11-02', wh: 8_000 },
  ], {
    '2026-10-31': { hc: 4000, hp: 6000 },
    '2026-11-01': { hc: 6000, hp: 6000 },
    '2026-11-02': { hc: 2000, hp: 6000 },
  }, { hc: 0.16, hp: 0.22, abonnement: 18 });

  assert.deepEqual(result.historique.map(({ mois, wh, hcWh, hpWh }) => ({ mois, wh, hcWh, hpWh })), [
    { mois: '2026-10', wh: 10_000, hcWh: 4000, hpWh: 6000 },
    { mois: '2026-11', wh: 20_000, hcWh: 8000, hpWh: 12_000 },
  ]);
  assert.ok(result.historique.every((mois) => Number.isFinite(mois.energieTtc) && Number.isFinite(mois.abonnementTtc)));
  assert.ok(result.historique.every((mois) => Number.isFinite(mois.totalTtc)));
  assert.ok(Number.isFinite(result.taxesMois.accise));
  assert.equal(result.taxesMois.abonnementHt, 1);
  assert.equal(result.taxesMois.tauxAcciseMwh, 30.62);
  assert.equal(result.taxesMois.partiel, true);
  assert.equal(result.taxesMois.ctaIsolable, false);
  assert.ok(Math.abs(result.taxesMois.totalTtc - result.mois.euros) < 0.01);
});

test('une courbe partielle conserve les Wh mesurés et estime seulement le solde', () => {
  const date = '2026-02-26';
  const jours = [{ date, wh: 10_000 }];
  const tarif = { hc: 0.1, hp: 0.2, abonnement: 0 };
  const cas = [
    { repartition: { hc: 300, hp: 0 }, estimee: true, euros: 1.97, hcWh: 300, hpWh: 9700 },
    { repartition: { hc: 4000, hp: 6000 }, estimee: false, euros: 1.60, hcWh: 4000, hpWh: 6000 },
  ];
  for (const { repartition, estimee, euros, hcWh, hpWh } of cas) {
    const cout = calculerCout(jours, { [date]: repartition }, tarif);
    assert.deepEqual(cout.hier, { euros, estimee, whCreuses: repartition.hc, whPleines: repartition.hp });
    assert.equal(cout.mois.euros, euros);
    assert.equal(cout.mois.estimee, estimee);
    const bilan = cout.historique[0];
    assert.deepEqual({ wh: bilan.wh, hcWh: bilan.hcWh, hpWh: bilan.hpWh, total: bilan.totalTtc, estimee: bilan.estimee },
      { wh: 10_000, hcWh, hpWh, total: euros, estimee });
  }
});

test('la part habituelle issue des jours complets estime le solde des jours partiels', () => {
  const cout = calculerCout([
    { date: '2026-02-25', wh: 10_000 }, { date: '2026-02-26', wh: 10_000 },
  ], {
    '2026-02-25': { hc: 4000, hp: 6000 }, '2026-02-26': { hc: 300, hp: 0 },
  }, { hc: 0.1, hp: 0.2, abonnement: 0 });
  assert.equal(cout.partCreuses, 40);
  assert.equal(cout.hier.euros, 1.58);
  assert.equal(cout.mois.euros, 3.18);
  assert.equal(cout.mois.estimee, true);
  assert.equal(cout.historique[0].hcWh, 8180);
  assert.equal(cout.historique[0].hpWh, 11820);
});

test('barèmes de taxes datés : accise, TVA abonnement et limite documentée', () => {
  const result = calculerCout(['2024-12-31','2025-01-01','2025-02-01','2025-07-31','2025-08-01','2026-01-31','2026-02-01','2026-07-31','2026-08-01'].map((date) => ({ date, wh: 1000 })), {},
    { hc: 0.30, hp: 0.30, abonnement: 31 });
  const taxes = new Map(result.historique.map((m) => [m.mois, m.taxes]));
  assert.equal(taxes.get('2024-12'), null, 'ne pas extrapoler un barème non documenté');
  assert.equal(taxes.get('2025-01'), null, 'janvier 2025 reste non ventilé');
  assert.equal(taxes.get('2025-02').tauxAcciseMwh, 33.70);
  assert.equal(taxes.get('2025-07').tauxAcciseMwh, 33.70);
  assert.equal(taxes.get('2025-07').tauxTvaAbonnement, 0.055);
  assert.equal(taxes.get('2025-08').tauxAcciseMwh, 29.98);
  assert.equal(taxes.get('2025-08').tauxTvaAbonnement, 0.20);
  assert.equal(taxes.get('2026-01').tauxAcciseMwh, 29.98);
  assert.equal(taxes.get('2026-02').tauxAcciseMwh, 30.85);
  assert.equal(taxes.get('2026-07').tauxAcciseMwh, 30.85);
  assert.equal(taxes.get('2026-08').tauxAcciseMwh, 30.62);
  assert.equal(taxes.get('2025-07').partiel, true, 'mois incomplet signalé');
});

for (const [date, debut, duree] of [
  ['2026-03-29', '2026-03-28T23:00:00Z', 23], ['2026-10-25', '2026-10-24T22:00:00Z', 25],
]) for (const local of [false, true]) {
  test(`Lot Électricité · fusion et projection du ${date}, horodatage ${local ? 'civil' : 'UTC'}`, () => {
    const paris = new Intl.DateTimeFormat('sv-SE', { dateStyle: 'short', timeStyle: 'medium', timeZone: 'Europe/Paris' });
    const lectures = Array.from({ length: duree * 2 }, (_, i) => {
      const fin = new Date(Date.parse(debut) + (i + 1) * 1_800_000);
      return mesure(local ? paris.format(fin) : fin.toISOString(), 1000 + i * 2);
    });
    const source = { reading_type: { unit: 'W', interval_length: 'PT30M' }, interval_reading: lectures };
    const uneFois = fusionnerCourbesEnedis(null, source);
    const fusion = fusionnerCourbesEnedis(uneFois, source);
    assert.deepEqual(fusion, uneFois);
    const { courbe } = presenterEnedis({ courbe: fusion });
    assert.equal(courbe.date, date);
    assert.equal(courbe.points.length, duree * 2);
    const jour = consommationParHeure(courbe.points, courbe.intervalleMinutes, { date });
    assert.equal(jour.heures.length, 24);
    assert.equal(jour.heures[1].wh, 1005);
    assert.equal(jour.heures[2].wh, duree === 25 ? 2022 : null);
    assert.equal(jour.totalWh, lectures.reduce((s, p) => s + Number(p.value) / 2, 0));
    assert.equal(jour.jourComplet, true);
  });
}

test('Lot Électricité · un trou en collecte ne prolonge pas le pas, une mesure vide reste absente', () => {
  const date = '2026-03-20';
  const source = { reading_type: { unit: 'W' }, interval_reading: [
    mesure(date + ' 00:30', 1000), mesure(date + ' 01:00', 1000),
    { date: date + ' 01:30', value: null }, { date: date + ' 02:00', value: ' ' },
    mesure(date + ' 02:30', 0), mesure(date + ' 03:00', 1000),
  ] };
  const { courbe } = presenterEnedis({ courbe: fusionnerCourbesEnedis(null, source) });
  const jour = consommationParHeure(courbe.points, courbe.intervalleMinutes, { date });
  assert.equal(jour.heures[1].wh, null);
  assert.equal(jour.heures[0].wh, 1000);
  assert.equal(jour.heures[2].wh, 500);
  assert.equal(jour.heures[2].complete, true);
});

test('Lot Électricité · une collecte partielle de la seconde occurrence ne remplace pas la première', () => {
  const local = '2026-10-25 02:30:00';
  const source = (...lectures) => ({ reading_type: { unit: 'W', interval_length: 'PT30M' }, interval_reading: lectures });
  const premier = mesure(local, 1000), second = mesure(local, 3000);
  const ancien = fusionnerCourbesEnedis(null, source(premier, second));
  const revoir = fusionnerCourbesEnedis(ancien, source(second));
  assert.deepEqual(revoir, ancien);
  const corrige = fusionnerCourbesEnedis(revoir, source(mesure(local.replace(' ', 'T') + '+01:00', 2000)));
  const { courbe } = presenterEnedis({ courbe: corrige });
  assert.equal(courbe.points.length, 2);
  assert.equal(consommationParHeure(courbe.points, 30, { date: courbe.date }).heures[2].wh, 1500);
});

test('Lot Électricité · un intervalle qui chevauche le changement d’heure garde toute son énergie', () => {
  for (const [fin, heure1, heure2, heure3] of [
    ['2026-03-29T01:15:00Z', 250, null, 250],
    ['2026-10-25T01:15:00Z', null, 500, null],
  ]) {
    const source = { reading_type: { unit: 'W', interval_length: 'PT30M' }, interval_reading: [mesure(fin, 1000)] };
    const { courbe } = presenterEnedis({ courbe: fusionnerCourbesEnedis(null, source) });
    const jour = consommationParHeure(courbe.points, 30, { date: courbe.date });
    assert.equal(jour.totalWh, 500);
    assert.deepEqual(jour.heures.slice(1, 4).map((h) => h.wh), [heure1, heure2, heure3]);
  }
});

test('Lot Électricité · un horaire civil inexistant ne crée pas de mesure dans l’heure suivante', () => {
  const courbe = { reading_type: { unit: 'W', interval_length: 'PT30M' }, interval_reading: [
    mesure('2026-03-29 02:30:00', 6000), mesure('2026-03-29 03:30:00', 1000),
  ] };
  const d = presenterEnedis({ courbe });
  const jour = consommationParHeure(d.courbe.points, 30, { date: d.courbe.date });
  assert.equal(jour.heures[2].wh, null);
  assert.equal(jour.heures[3].wh, 500);
});
