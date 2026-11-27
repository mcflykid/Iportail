// Consommation électrique (MyElectricalData) : lecture, heures creuses, coût, cache et confidentialité.
import assert from 'node:assert/strict';
import test from 'node:test';
import { mkdtemp, rm } from 'node:fs/promises';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { calculerCout, creerEnedis, demoEnedis, lectures, plagesCreuses, repartirCourbe } from '../server/prive/sources/enedis.js';
import { bilanEnedis } from '../web/public/widget-enedis.js';

const PDL = '12345678901234', JETON = 'jeton-de-test-aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa';
const jour = (wh, date) => ({ value: String(wh), date });
const json = (corps, statut = 200) => new Response(JSON.stringify(corps), { status: statut, headers: { 'Content-Type': 'application/json' } });

test('lectures : Wh, kWh converti, valeurs invalides écartées', () => {
  assert.deepEqual(lectures({ meter_reading: { reading_type: { unit: 'Wh' }, interval_reading: [jour(1500, '2026-11-24'), { value: 'x', date: '2026-11-25' }] } }),
    [{ date: '2026-11-24', valeur: 1500, unite: 'WH', intervalleMinutes: null }]);
  assert.equal(lectures({ meter_reading: { reading_type: { unit: 'kWh' }, interval_reading: [jour(2.5, '2026-11-24')] } })[0].valeur, 2500);
  assert.deepEqual(lectures({ meter_reading: { reading_type: { unit: 'VA' }, interval_reading: [jour(7450, '2026-11-24')] } })[0],
    { date: '2026-11-24', valeur: 7450, unite: 'VA', intervalleMinutes: null });
  assert.deepEqual(lectures({ meter_reading: { reading_type: { unit: 'kVA' }, interval_reading: [jour(7.45, '2026-11-24')] } })[0],
    { date: '2026-11-24', valeur: 7450, unite: 'VA', intervalleMinutes: null });
  assert.deepEqual(lectures(null), []);
});

test('heures creuses : texte du contrat Enedis ou saisie, plage qui passe minuit', () => {
  assert.deepEqual(plagesCreuses('HC (22H00-6H00)'), [[1320, 360]]);
  assert.deepEqual(plagesCreuses('02:00-07:00;12:30-14:30'), [[120, 420], [750, 870]]);
  const courbe = { meter_reading: { reading_type: { unit: 'W', interval_length: 'PT30M' }, interval_reading: [
    { value: '1000', date: '2026-11-24 22:30:00' },   // 22:00-22:30 : creuse
    { value: '2000', date: '2026-11-24 19:00:00' },   // 18:30-19:00 : pleine
    { value: '400', date: '2026-11-25 00:00:00' },    // 23:30-00:00 du 24 : creuse
  ] } };
  assert.deepEqual(repartirCourbe(courbe, plagesCreuses('22:00-06:00')), { '2026-11-24': { hc: 700, hp: 1000 } });
});

test('répartition horaire respectée et créneau traversant la frontière HC ventilé', () => {
  const courbe = { meter_reading: { reading_type: { unit: 'W', interval_length: 'PT60M' }, interval_reading: [
    { value: '1000', date: '2026-11-24 22:30:00' },
    { value: '600', date: '2026-11-24 23:30:00' },
  ] } };
  assert.deepEqual(repartirCourbe(courbe, plagesCreuses('22:00-06:00')), { '2026-11-24': { hc: 1100, hp: 500 } });
  assert.equal(lectures(courbe)[0].intervalleMinutes, 60);
});

test('coût : exact avec la répartition, estimé sinon, abonnement au prorata', () => {
  const tarif = { hc: 0.1589, hp: 0.2142, abonnement: 15.86 };
  const jours = [{ date: '2026-11-23', wh: 10_000 }, { date: '2026-11-24', wh: 10_000 }];
  const c = calculerCout(jours, { '2026-11-24': { hc: 4000, hp: 6000 } }, tarif);
  const attendu = (4000 * 0.1589 + 6000 * 0.2142) / 1000 + 15.86 / 30;
  assert.equal(c.hier.euros, Math.round(attendu * 100) / 100);
  assert.equal(c.hier.estimee, false);
  assert.equal(c.mois.estimee, true);   // le 23 n'a pas de répartition : estimé avec la part moyenne (40 %)
  assert.equal(c.partCreuses, 40);
  assert.equal(calculerCout(jours, {}, null), null);
});

test('lecteur : adresse fixe, jeton en en-tête, cache de 6 h, rien de privé renvoyé', async () => {
  const dossier = await mkdtemp(join(tmpdir(), 'nexus-enedis-'));
  try {
    let t = Date.parse('2026-11-26T09:00:00Z');
    const appels = [];
    const appeler = async (url, options) => {
      appels.push(url.href);
      assert.equal(url.origin, 'https://www.myelectricaldata.fr');
      assert.equal(options.headers.Authorization, JETON);
      assert.equal(options.redirect, 'manual');
      if (url.pathname.startsWith('/daily_consumption/')) return json({ meter_reading: { reading_type: { unit: 'Wh' }, interval_reading: [jour(8000, '2026-11-24'), jour(9000, '2026-11-25')] } });
      if (url.pathname.startsWith('/consumption_load_curve/')) return json({ meter_reading: { reading_type: { unit: 'W' }, interval_reading: [{ value: '600', date: '2026-11-25 23:00:00' }, { value: '900', date: '2026-11-26 00:00:00' }] } });
      if (url.pathname.startsWith('/contracts/')) return json({ customer: { usage_points: [{ contracts: { subscribed_power: '6 kVA', offpeak_hours: 'HC (22H00-6H00)' } }] } });
      throw new Error('chemin inattendu ' + url.pathname);
    };
    const env = { ENEDIS_PDL: PDL, MYELECTRICALDATA_TOKEN: JETON, ENEDIS_PRIX_HC: '0,1589', ENEDIS_PRIX_HP: '0,2142', ENEDIS_ABONNEMENT: '15,86' };
    const lire = creerEnedis(env, { appeler, horloge: () => t, dossier });
    const d = await lire();
    assert.equal(appels.length, 3);
    assert.ok(appels[0].includes('/daily_consumption/' + PDL + '/start/2025-11-25/end/2026-11-26/cache/'));
    assert.deepEqual(d.jours.map((j) => j.wh), [8000, 9000]);
    assert.equal(d.contrat.puissance, '6 kVA');
    assert.equal(d.contrat.creuses, '22:00-06:00');
    assert.ok(d.cout.hier.euros > 0);
    const texte = JSON.stringify(d);
    assert.ok(!texte.includes(PDL) && !texte.includes(JETON), 'PDL ou jeton renvoyé au navigateur');
    t += 60 * 60_000;
    await lire();
    assert.equal(appels.length, 3, 'relu avant 6 h');
    // Nouveau démarrage : le relevé gardé sur disque est servi même si la passerelle refuse (consentement expiré).
    const refus = creerEnedis(env, { appeler: async () => json({ detail: 'expiré' }, 403), horloge: () => t + 7 * 3_600_000, dossier });
    const r = await refus();
    assert.deepEqual(r.jours.map((j) => j.wh), [8000, 9000]);
    assert.equal(r.alerte, 'consentement');
  } finally { await rm(dossier, { recursive: true, force: true }); }
});

test('lecteur : rien sans PDL et jeton valides ; démonstration complète', () => {
  assert.equal(creerEnedis({ ENEDIS_PDL: '123', MYELECTRICALDATA_TOKEN: JETON }), null);
  assert.equal(creerEnedis({ ENEDIS_PDL: PDL }), null);
  const demo = demoEnedis(Date.parse('2026-11-26T09:00:00Z'));
  assert.equal(demo.demo, true);
  assert.equal(demo.jours.at(-1).date, '2026-11-25');
  assert.equal(demo.courbe.points.length, 48);
  assert.ok(demo.cout.hier.euros > 0);
});

test('widget : bilan d’hier, du mois et écart avec la veille', () => {
  const b = bilanEnedis([{ date: '2026-10-31', wh: 5000 }, { date: '2026-11-24', wh: 8000 }, { date: '2026-11-25', wh: 10_000 }], '2026-11-26');
  assert.equal(b.estHier, true);
  assert.equal(b.variation, 25);
  assert.equal(b.totalMois, 18_000);
  assert.equal(b.joursMois, 2);
});

test('passerelle v2 : jeton client_id / client_secret, PDL détecté, réponses enveloppées, jeton redemandé après un 401', async () => {
  let t = Date.parse('2026-11-26T09:00:00Z'), jetons = 0, refusUneFois = true;
  const appels = [];
  const appeler = async (url, options) => {
    appels.push(options.method === 'POST' ? 'POST ' + url.pathname : url.pathname + url.search);
    assert.equal(url.origin, 'https://www.v2.myelectricaldata.fr');
    if (url.pathname === '/api/accounts/token') {
      const corps = new URLSearchParams(options.body);
      assert.equal(corps.get('grant_type'), 'client_credentials');
      assert.equal(corps.get('client_id'), 'cli_identifiantdetest');
      jetons++;
      return json({ access_token: 'acces-' + jetons, token_type: 'bearer', expires_in: 3600 });
    }
    assert.match(options.headers.Authorization, /^Bearer acces-\d$/);
    if (url.pathname === '/api/pdl') return json({ success: true, data: [{ usage_point_id: PDL, is_active: true }] });
    if (url.pathname.startsWith('/api/enedis/consumption/daily/')) {
      if (refusUneFois) { refusUneFois = false; return json({ detail: 'expiré' }, 401); }
      return json({ success: true, data: { meter_reading: { reading_type: { unit: 'Wh' }, interval_reading: [jour(7000, '2026-11-25')] } } });
    }
    if (url.pathname.startsWith('/api/enedis/consumption/detail/')) return json({ success: true, data: { meter_reading: { reading_type: { unit: 'W' }, interval_reading: [] } } });
    if (url.pathname.startsWith('/api/enedis/contract/')) return json({ success: true, data: { usage_points: [{ contracts: { subscribed_power: '6 kVA', offpeak_hours: 'HC (22H00-6H00)' } }] } });
    throw new Error('chemin inattendu ' + url.pathname);
  };
  const lire = creerEnedis({ MYELECTRICALDATA_CLIENT_ID: 'cli_identifiantdetest', MYELECTRICALDATA_CLIENT_SECRET: 'secret-de-test-aaaaaaaaaaaaaaaaaaaa' }, { appeler, horloge: () => t });
  const d = await lire();
  assert.deepEqual(d.jours, [{ date: '2026-11-25', wh: 7000 }]);
  assert.equal(d.contrat.puissance, '6 kVA');
  assert.equal(jetons, 2, 'le jeton refusé (401) est redemandé une fois');
  assert.ok(appels.includes('/api/pdl'));
  assert.ok(appels.some((a) => a.startsWith('/api/enedis/consumption/daily/' + PDL + '?start=2023-11-26&end=2026-11-26&use_cache=true')));
  assert.ok(!JSON.stringify(d).includes(PDL));
});

test('passerelle v2 : Client ID essayé tel quel, puis avec « cli_ » si refusé', async () => {
  let envoye;
  const appeler = async (url, options) => {
    if (url.pathname === '/api/accounts/token') {
      envoye = new URLSearchParams(options.body).get('client_id');
      return envoye.startsWith('cli_') ? json({ access_token: 'a', expires_in: 3600 }) : json({ detail: 'Invalid client credentials' }, 401);
    }
    if (url.pathname === '/api/pdl') return json({ success: true, data: [] });
    return json({ success: true, data: {} });
  };
  const lire = creerEnedis({ MYELECTRICALDATA_CLIENT_ID: 'identifiantdetest', MYELECTRICALDATA_CLIENT_SECRET: 'secret-de-test-aaaaaaaaaaaaaaaaaaaa' }, { appeler });
  await lire().catch(() => {});
  assert.equal(envoye, 'cli_identifiantdetest');
});
