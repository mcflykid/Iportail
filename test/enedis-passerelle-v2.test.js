// Passerelle MyElectricalData v2, alignée sur son client officiel (dépôt MyElectricalData/myelectricaldata_new) :
// format de mesures 2026, courbe par semaines avec le cache, refus classés (quota, courbe non souscrite, accès, panne).
// Réponses fictives conformes au schéma APIResponse / ErrorDetail de l'OpenAPI publique de la passerelle.
import assert from 'node:assert/strict';
import test from 'node:test';
import { creerEnedis, lectures, raisonRefusPasserelle } from '../server/prive/sources/enedis.js';
import { creerJournalDemarrage } from '../server/journal-technique.js';

const PDL = '12345678901234';
const SECRET = 'secret-local-test-abcdefghijkl';
const maintenant = Date.parse('2026-11-27T12:00:00Z');
const json = (corps, status = 200) => new Response(JSON.stringify(corps), { status, headers: { 'Content-Type': 'application/json' } });
// Mesure au format 2026 (grandeur[].points[]), enveloppée comme le fait la passerelle.
const mesure2026 = (unite, points, pas) => ({ success: true, data: { idPrm: PDL, etapeMetier: 'BRUT', ...(pas ? { pas } : {}),
  grandeur: [{ grandeurMetier: 'CONS', unite, points }] } });
const demiHeures = (jour) => Array.from({ length: 48 }, (_, i) => {
  const minutes = (i + 1) * 30, fin = minutes === 1440;
  const date = fin ? new Date(Date.parse(jour + 'T12:00:00Z') + 86_400_000).toISOString().slice(0, 10) : jour;
  const heure = String(Math.floor(minutes / 60) % 24).padStart(2, '0') + ':' + String(minutes % 60).padStart(2, '0');
  return { v: String(400 + i), d: `${date} ${heure}:00`, p: 'PT30M', n: 'B' };
});
const refus = (code, message, extra = {}) => ({ success: false, error: { code, message, ...extra } });

function lecteur({ detail, journal = () => {}, diagnosticCourbe = null }) {
  const appels = [];
  const appeler = async (url, options) => {
    appels.push({ url, headers: options.headers });
    if (url.pathname === '/api/accounts/token') return json({ access_token: 'jeton-local-de-test', expires_in: 3600 });
    if (url.pathname.startsWith('/api/enedis/consumption/daily/')) return json(mesure2026('Wh', [{ v: '10000', d: '2026-11-26' }], 'P1D'));
    if (url.pathname.startsWith('/api/enedis/consumption/detail/')) return detail(url.searchParams.get('start'), url.searchParams.get('end'));
    if (url.pathname.startsWith('/api/enedis/power/')) return json(mesure2026('VA', [{ v: '5100', d: '2026-11-26 19:03:35' }], 'P1D'));
    if (url.pathname.startsWith('/api/enedis/contract/')) return json({ success: true, data: { usage_points: [{ contracts: { subscribed_power: '6 kVA' } }] } });
    throw new Error('Route fictive inattendue');
  };
  const lire = creerEnedis({ ENEDIS_PDL: PDL, MYELECTRICALDATA_CLIENT_ID: 'identifiant-client-test', MYELECTRICALDATA_CLIENT_SECRET: SECRET },
    { appeler, horloge: () => maintenant, journal, diagnosticCourbe });
  return { lire, appels };
}

test('format 2026 : mesures lues, en-tête X-MED-Format envoyé sur les mesures seulement', async () => {
  const { lire, appels } = lecteur({ detail: (debut) => json(debut === '2026-11-20' ? mesure2026('W', demiHeures('2026-11-26')) : { success: false, error: { code: 'NO_DATA', message: 'No consumption data available for this period' } }) });
  const donnees = await lire();
  assert.deepEqual(donnees.jours, [{ date: '2026-11-26', wh: 10000 }]);
  assert.equal(donnees.puissanceMax.va, 5100);
  assert.equal(donnees.courbe.date, '2026-11-26');
  assert.equal(donnees.courbe.points.length, 48);
  assert.equal(donnees.courbe.intervalleMinutes, 30);
  assert.equal(donnees.courbeEtat, null);
  for (const { url, headers } of appels.filter(({ url }) => url.pathname.startsWith('/api/enedis/'))) {
    const attendu = url.pathname.includes('/contract/') ? undefined : '2026';
    assert.equal(headers['X-MED-Format'], attendu, url.pathname.replace(PDL, '…'));
  }
  // L’ancien format reste lu (relevés déjà enregistrés sur le volume).
  assert.equal(lectures({ meter_reading: { reading_type: { unit: 'Wh' }, interval_reading: [{ date: '2026-11-26', value: '5' }] } })[0].valeur, 5);
});

test('courbe : 7 jours par appel, du plus récent au plus ancien, cache de la passerelle, 8 semaines par passage', async () => {
  const demandes = [];
  const { lire } = lecteur({ detail: (debut, fin) => {
    demandes.push([debut, fin]);
    return json(mesure2026('W', demiHeures(debut)));
  } });
  await lire();
  assert.deepEqual(demandes[0], ['2026-11-20', '2026-11-27'], 'la semaine récente d’abord');
  assert.equal(demandes.length, 1 + 8);
  for (const [i, [debut, fin]] of demandes.entries()) {
    const jours = (Date.parse(fin) - Date.parse(debut)) / 86_400_000;
    assert.ok(jours > 0 && jours <= 7, `appel ${i} : ${jours} jours`);
    if (i > 1) assert.equal(fin, demandes[i - 1][0], 'les semaines se suivent vers le passé');
  }
});

test('courbe au pas de 10 minutes : l’historique s’arrête quand la mémoire est pleine', async () => {
  const demandes = [];
  const dixMinutes = (debut) => Array.from({ length: 7 * 144 }, (_, i) => {
    const t = new Date(Date.parse(debut + 'T00:10:00Z') + i * 600_000).toISOString();
    return { v: '300', d: t.slice(0, 10) + ' ' + t.slice(11, 19), p: 'PT10M' };
  });
  const { lire } = lecteur({ detail: (debut) => { demandes.push(debut); return json(mesure2026('W', dixMinutes(debut))); } });
  for (let passage = 0; passage < 4; passage++) await lire.actualiser();
  const total = demandes.length;
  await lire.actualiser();
  assert.equal(demandes.length, total + 1, 'seule la semaine récente est redemandée');
});

test('courbe non souscrite (ADAM-ERR0191) : l’historique s’arrête et la semaine n’est pas redemandée', async () => {
  const demandes = [];
  const { lire } = lecteur({ detail: (debut, fin) => {
    demandes.push([debut, fin]);
    if (debut === '2026-11-20') return json(mesure2026('W', demiHeures('2026-11-20')));
    return json(refus('ENEDIS_ERROR', `Failed to fetch ${debut} to ${fin}: ADAM-ERR0191 aucun service souscrit`));
  } });
  const donnees = await lire();
  assert.equal(demandes.length, 2);
  assert.equal(donnees.courbeEtat, null, 'la semaine récente reste affichée');
  assert.ok(donnees.courbe.points.length > 0);
});

test('refus de la courbe récente : quota, courbe non activée, accès refusé et panne restent distincts', async (t) => {
  const cas = [
    { nom: 'quota du compte', reponse: () => json(refus('RATE_LIMIT_EXCEEDED', 'Daily rate limit exceeded (50/50).')),
      etat: 'quota', journal: '[enedis] courbe détaillée reportée : quota de la passerelle atteint', id: 'enedis_courbe_quota' },
    { nom: 'quota Enedis avec heure de reprise', reponse: () => json(refus('ENEDIS_RATE_LIMITED', 'Enedis rate limit reached (HTTP 429). Try again later.', { retry_at: '2026-11-27T13:00:00Z', reason: 'load_curve_budget' })),
      etat: 'quota', journal: '[enedis] courbe détaillée reportée : quota de la passerelle atteint', id: 'enedis_courbe_quota' },
    { nom: 'HTTP 429', reponse: () => json({ detail: 'Too many requests' }, 429),
      etat: 'quota', journal: '[enedis] courbe détaillée reportée : quota de la passerelle atteint (HTTP 429)', id: 'enedis_courbe_quota' },
    { nom: 'consentement courbe de charge absent', reponse: () => json(refus('ENEDIS_ERROR', `Failed to fetch: ADAM-ERR0191 pour ${PDL}`)),
      etat: 'non-souscrite', journal: '[enedis] courbe détaillée non activée : consentement « courbe de charge » absent chez Enedis (à compléter sur MyElectricalData)', id: 'enedis_courbe_non_souscrite' },
    { nom: 'accès refusé par Enedis', reponse: () => json(refus('ENEDIS_ACCESS_DENIED', 'Enedis denied access to this usage point (HTTP 403).')),
      etat: 'refusee', journal: '[enedis] courbe détaillée refusée', id: 'enedis_courbe_refusee' },
    { nom: 'erreur Enedis quelconque', reponse: () => json(refus('ENEDIS_ERROR', 'Enedis timeout')),
      etat: 'indisponible', journal: '[enedis] courbe détaillée indisponible', id: 'enedis_courbe_indisponible' },
    { nom: 'panne de la passerelle', reponse: () => new Response('<html>Bad gateway</html>', { status: 502, headers: { 'Content-Type': 'text/html' } }),
      etat: 'indisponible', journal: '[enedis] courbe détaillée indisponible (HTTP 502)', id: 'enedis_courbe_indisponible' },
  ];
  for (const c of cas) await t.test(c.nom, async () => {
    const journal = [], demandes = [];
    const { lire } = lecteur({ detail: (debut, fin) => { demandes.push([debut, fin]); return c.reponse(); }, journal: (l) => journal.push(l) });
    const donnees = await lire();
    assert.deepEqual(donnees.jours, [{ date: '2026-11-26', wh: 10000 }], 'le quotidien reste disponible');
    assert.equal(donnees.alerte, null);
    assert.equal(donnees.courbeEtat, c.etat);
    assert.deepEqual(journal, [c.journal]);
    assert.equal(demandes.length, 1, 'aucun historique demandé après un refus');
    assert.ok(!JSON.stringify([journal, donnees]).includes(PDL), 'pas de PDL dans le journal ni les données');
    assert.ok(!JSON.stringify([journal, donnees]).includes(SECRET));

    const technique = [];
    const diagnostic = creerJournalDemarrage({ ROLE: 'prive', IPORTAIL_LOG_FORMAT: 'json' }, (ligne) => technique.push(JSON.parse(ligne)), { version: '0.0.0-test', horloge: () => 0 });
    await lecteur({ detail: c.reponse, diagnosticCourbe: diagnostic.enedisCourbe }).lire();
    assert.deepEqual(technique.filter((l) => l.id?.startsWith('enedis_courbe_')).map((l) => l.id), [c.id]);
  });
});

test('une grandeur 2026 sans points laisse lire la structure v5', () => {
  const v5 = { usage_point: [{ meter_reading: { reading_type: { unit: 'Wh' }, interval_reading: [{ date: '2026-11-26', value: '5' }] } }] };
  assert.equal(lectures({ ...v5, grandeur: [{ grandeurMetier: 'CONS' }] }).length, 1);
  assert.equal(lectures({ ...v5, grandeur: [] }).length, 1);
});

test('codes d’erreur de la passerelle', () => {
  assert.equal(raisonRefusPasserelle({ code: 'RATE_LIMIT_EXCEEDED', message: 'x' }), 'quota');
  assert.equal(raisonRefusPasserelle({ code: 'ENEDIS_RATE_LIMITED', message: 'x' }), 'quota');
  assert.equal(raisonRefusPasserelle({ code: 'ENEDIS_ERROR', message: 'ADAM-ERR0191' }), 'non-souscrite');
  assert.equal(raisonRefusPasserelle({ code: 'ENEDIS_ACCESS_DENIED', message: 'x' }), 'consentement');
  assert.equal(raisonRefusPasserelle({ message: 'Pas de consentement détecté sur le point de livraison' }), 'consentement');
  assert.equal(raisonRefusPasserelle({ code: 'NO_DATA', message: 'x' }), 'vide');
  assert.equal(raisonRefusPasserelle({ code: 'ENEDIS_ERROR', message: 'timeout' }), 'refus');
});
