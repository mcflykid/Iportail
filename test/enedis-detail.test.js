import assert from 'node:assert/strict';
import test from 'node:test';
import { calculerCout, creerEnedis } from '../server/prive/sources/enedis.js';

const PDL = '12345678901234';
const json = (corps) => new Response(JSON.stringify(corps), { headers: { 'Content-Type': 'application/json' } });
const mesure = (date, value) => ({ date, value: String(value) });

test('lecture enrichie v2 : trois ans de jours, un an de courbe et puissance maximale', async () => {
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
  assert.equal(detail.searchParams.get('use_cache'), 'false');
  assert.equal(detail.searchParams.get('start'), '2026-11-20');
  assert.ok(datesDemandees.some(({url}) => url.pathname.includes('/consumption/detail/') &&
    url.searchParams.get('use_cache') === 'true'), 'le premier chargement conserve la demande d’historique');
  assert.equal(detail.searchParams.get('end'), '2026-11-27');
  assert.ok(Number.isFinite(Date.parse(detail.searchParams.get('start') + 'T00:00:00Z')));
  assert.ok(!JSON.stringify(donnees).includes(PDL), 'le PDL ne sort pas de la source privée');
  assert.ok(!JSON.stringify(donnees).includes('identifiant-client-test'), 'le client id ne sort pas de la source privée');
  assert.ok(!JSON.stringify(donnees).includes('secret-local-test'), 'le secret ne sort pas de la source privée');
});

test('le diagnostic de la courbe détaillée conserve le quotidien et filtre les détails du fournisseur', async (t) => {
  const releves = (unit, interval_reading) => ({ meter_reading: { reading_type: { unit }, interval_reading } });
  const point = mesure('2026-11-26 23:00:00', 800);
  const sentinelle = 'detail-fournisseur-' + PDL;
  const cas = [
    { nom: 'courbe disponible', statut: 200, points: [point], attendu: [] },
    { nom: 'courbe vide', statut: 200, points: [], attendu: ['[enedis] courbe détaillée vide'] },
    { nom: 'refus du fournisseur', statut: 403, attendu: ['[enedis] courbe détaillée refusée (HTTP 403)'] },
    { nom: 'fournisseur indisponible', statut: 503, attendu: ['[enedis] courbe détaillée indisponible (HTTP 503)'] },
  ];
  for (const { nom, statut, points, attendu } of cas) await t.test(nom, async () => {
    const journal = [];
    const lire = creerEnedis({
      ENEDIS_PDL: PDL,
      MYELECTRICALDATA_CLIENT_ID: 'identifiant-client-test',
      MYELECTRICALDATA_CLIENT_SECRET: 'secret-local-test-abcdefghijkl',
    }, { journal: (ligne) => journal.push(ligne), horloge: () => Date.parse('2026-11-27T12:00:00Z'),
      appeler: async ({ pathname }) => {
        if (pathname === '/api/accounts/token') return json({ access_token: 'jeton-local-de-test', expires_in: 3600 });
        if (pathname.includes('/consumption/daily/')) return json(releves('Wh', [mesure('2026-11-26', 10000)]));
        if (pathname.includes('/consumption/detail/')) {
          if (statut === 200) return json(releves('W', points));
          return new Response(JSON.stringify({ detail: sentinelle }), { status: statut, headers: { 'Content-Type': 'application/json' } });
        }
        if (pathname.includes('/power/')) return json(releves('VA', []));
        if (pathname.includes('/contract/')) return json({});
        throw new Error('Route fictive inattendue');
      },
    });
    const donnees = await lire();
    assert.deepEqual(donnees.jours, [{ date: '2026-11-26', wh: 10000 }]);
    assert.equal(donnees.alerte, null);
    assert.equal(donnees.courbe?.points.length ?? 0, points?.length ?? 0);
    assert.deepEqual(journal, attendu);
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
