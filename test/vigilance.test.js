import test from 'node:test';
import assert from 'node:assert/strict';
import { DatabaseSync } from 'node:sqlite';
import { analyserFluxMeteoAlarm, creerVigilance, lireCarteVigilance, lireFluxMeteoAlarm } from '../modules/meteo/sources.mjs';
import { creerCentreNotifications } from '../server/supervision/centre-notifications.js';
import { enregistrerVigilance } from '../server/supervision/vigilance.js';

const date = Date.parse('2026-11-24T12:00:00Z');
const carte = (apres = []) => ({ product: { periods: [
  { echeance: 'J', begin_validity_time: '2026-11-24T05:00:00Z', end_validity_time: '2026-11-24T23:00:00Z',
    timelaps: { domain_ids: [
      { domain_id: '84', phenomenon_items: [{ phenomenon_id: '1', phenomenon_max_color_id: 4 }] },
      { domain_id: '75', phenomenon_items: apres },
    ] } },
  { echeance: 'J1', begin_validity_time: '2026-11-24T23:00:00Z', end_validity_time: '2026-11-25T23:00:00Z',
    timelaps: { domain_ids: [{ domain_id: '75', phenomenon_items: [{ phenomenon_id: '9', phenomenon_max_color_id: 4 }] }] } },
] } });
const orages = { phenomenon_id: '3', phenomenon_max_color_id: 3 };
const pluie = { phenomenon_id: '2', phenomenon_max_color_id: 2 };
const jaune = { code: 2, phenomene: 'Pluie-inondation', niveau: 'jaune' };
const orange = { code: 3, phenomene: 'Orages', niveau: 'orange' };
const rouge = { ...orange, niveau: 'rouge' };
const flux = (actualites, maj = date) => `<?xml version="1.0"?>
<feed xmlns="http://www.w3.org/2005/Atom"><updated>${new Date(maj).toISOString()}</updated>
${actualites.map(({ zone = 'Paris', geo = 'FR101', couleur = 'Yellow', evenement = 'Moderate wind warning', debut = date - 60_000, fin = date + 3_600_000, statut = 'Actual', type = 'Alert' }) => `<entry>
<valueName>NUTS3</valueName><value>${geo}</value><areaDesc>${zone}</areaDesc>
<title>${couleur} warning for France - ${zone}</title><event>${evenement}</event>
<onset>${new Date(debut).toISOString()}</onset><expires>${new Date(fin).toISOString()}</expires>
<status>${statut}</status><message_type>${type}</message_type></entry>`).join('')}
</feed>`;

test('la vigilance sélectionne Paris, la période en vigueur et des libellés fixes', () => {
  assert.deepEqual(lireCarteVigilance(carte([pluie, orages]), date), [orange, jaune]);
  assert.deepEqual(lireCarteVigilance(carte(), date), []);
  assert.equal(lireCarteVigilance(carte(), Date.parse('2026-11-26')), null);
  assert.equal(lireCarteVigilance(carte([{ phenomenon_id: 'inattendu', phenomenon_max_color_id: 4 }]), date), null);
});

test('la carte sélectionne le département configuré parmi plusieurs domaines', () => {
  const multi = carte([pluie]);
  multi.product.periods[0].timelaps.domain_ids.push({ domain_id: '69', phenomenon_items: [orages] });
  assert.deepEqual(lireCarteVigilance(multi, date, { departement: '69', zone: 'Rhône', nuts: 'FRK26' }), [orange]);
  assert.equal(lireCarteVigilance(multi, date, { departement: '69', zone: 'Rhône', nuts: 'FRK26' }).length, 1);
});

test('la configuration de vigilance expose le nom validé et revient à Paris si elle est incomplète', () => {
  const config = { departement: '69', zone: 'Rhône', nuts: 'FRK26' };
  assert.equal(creerVigilance({ ...config }).lieu, 'Rhône');
  assert.equal(creerVigilance({ departement: '69' }).lieu, 'Paris');
});

test('le flux public accepte uniquement les bulletins Paris actuels et les dates fraîches', () => {
  const fluxValide = flux([
    { evenement: 'Moderate wind warning', couleur: 'Yellow' },
    { evenement: 'Severe wind warning', couleur: 'Orange' },
    { zone: 'Bouches-du-Rhône', geo: 'FR824', evenement: 'Extreme wind warning', couleur: 'Red' },
  ]);
  assert.deepEqual(lireFluxMeteoAlarm(fluxValide, date), [{ code: 1, phenomene: 'Vent', niveau: 'orange' }]);
  assert.deepEqual(lireFluxMeteoAlarm(flux([], date), date), []);
  assert.equal(lireFluxMeteoAlarm(flux([{ type: 'Cancel' }]), date), null);
  assert.equal(lireFluxMeteoAlarm(flux([{ type: 'Alert' }, { type: 'Cancel' }]), date), null);
  assert.equal(lireFluxMeteoAlarm(flux([{ geo: 'FR824' }]), date), null);
  assert.equal(lireFluxMeteoAlarm(flux([{ evenement: 'Unexpected warning' }]), date), null);
  assert.deepEqual(lireFluxMeteoAlarm(flux([{ debut: date + 60_000 }]), date), []);
  // Un flux inchangé depuis plus de 2 h reste valide ; au-delà de 12 h, il est périmé.
  assert.deepEqual(lireFluxMeteoAlarm(flux([], date - 7_200_001), date), []);
  assert.equal(lireFluxMeteoAlarm(flux([], date - 12 * 3_600_000 - 1), date), null);
  assert.equal(lireFluxMeteoAlarm(flux([], date + 300_001), date), null);
  assert.equal(lireFluxMeteoAlarm(fluxValide.replace('</feed>', ''), date), null);
  assert.equal(lireFluxMeteoAlarm(fluxValide.replace('</entry>', '</feed>'), date), null);
  assert.equal(lireFluxMeteoAlarm('<!DOCTYPE x [<!ENTITY y "z">]><feed/>', date), null);
});

test('le flux MeteoAlarm suit la zone et le code NUTS configurés', () => {
  const config = { departement: '69', zone: 'Rhône', nuts: 'FRK26' };
  assert.deepEqual(lireFluxMeteoAlarm(flux([{ zone: 'Rhône', geo: 'FRK26', evenement: 'Severe wind warning', couleur: 'Orange' }]), date, config),
    [{ code: 1, phenomene: 'Vent', niveau: 'orange' }]);
  assert.deepEqual(lireFluxMeteoAlarm(flux([{ zone: 'Paris', geo: 'FR101' }]), date, config), []);
  assert.equal(lireFluxMeteoAlarm(flux([{ zone: 'Rhône', geo: 'FR101' }]), date, config), null);
  const codesHistoriques = { ...config, nuts: 'FRX01, FRX02' };
  for (const geo of ['FRX01', 'FRX02']) {
    assert.deepEqual(lireFluxMeteoAlarm(flux([{ zone: 'Rhône', geo }]), date, codesHistoriques),
      [{ code: 1, phenomene: 'Vent', niveau: 'jaune' }]);
  }
});

test('le lecteur de vigilance est optionnel et mutualise les requêtes avec une échéance', async () => {
  let appels = 0;
  let maintenant = date;
  const appeler = async (url, options) => {
    appels++;
    assert.equal(String(url), 'https://public-api.meteofrance.fr/public/DPVigilance/v1/cartevigilance/encours');
    assert.equal(options.redirect, 'error');
    assert.equal(options.headers.Authorization, 'Bearer jeton-test');
    assert.ok(options.signal instanceof AbortSignal);
    return Response.json(carte([orages]));
  };
  const publique = creerVigilance({ appeler: async () => { throw new Error('ne doit pas être utilisé'); } });
  assert.equal(typeof publique, 'function');
  const lire = creerVigilance({ jeton: 'jeton-test', appeler, horloge: () => maintenant });
  assert.deepEqual(await Promise.all([lire(), lire()]), [[orange], [orange]]);
  assert.equal(appels, 1);
  maintenant += 300_000;
  assert.deepEqual(await lire(), [orange]);
  assert.equal(appels, 2);
});

test('sans jeton, le lecteur utilise le flux Atom public avec un cache partagé', async () => {
  let appels = 0, maintenant = date;
  const appeler = async (url, options) => {
    appels++;
    assert.equal(String(url), 'https://feeds.meteoalarm.org/feeds/meteoalarm-legacy-atom-france');
    assert.equal(options.redirect, 'error');
    assert.equal(options.headers.Accept, '*/*');
    assert.ok(options.signal instanceof AbortSignal);
    return new Response(flux([{ evenement: 'Moderate thunderstorm warning', couleur: 'Orange' }], maintenant),
      { headers: { 'content-type': 'application/atom+xml; charset=utf-8' } });
  };
  const lire = creerVigilance({ appeler, horloge: () => maintenant });
  assert.deepEqual(await Promise.all([lire(), lire()]), [[orange], [orange]]);
  assert.equal(appels, 1);
  maintenant += 300_000;
  assert.deepEqual(await lire(), [orange]);
  assert.equal(appels, 2);
});

test('le lecteur utilise la clé API dans son en-tête et ignore un jeton de secours', async () => {
  const lire = creerVigilance({ cle: 'cle-vigilance-test', jeton: 'jeton-test', horloge: () => date,
    appeler: async (_url, { headers }) => {
      assert.equal(headers.apikey, 'cle-vigilance-test');
      assert.equal(headers.Authorization, undefined);
      return Response.json(carte());
    } });
  assert.deepEqual(await lire(), []);
});

test('une panne de l’API Météo-France bascule sur le flux public sans envoyer la clé', async () => {
  let appels = 0;
  const lire = creerVigilance({ cle: 'cle-test', horloge: () => date, journal: () => {}, appeler: async (url, options) => {
    appels++;
    if (appels === 1) {
      assert.equal(String(url), 'https://public-api.meteofrance.fr/public/DPVigilance/v1/cartevigilance/encours');
      assert.equal(options.headers.apikey, 'cle-test');
      return new Response(null, { status: 503 });
    }
    assert.equal(String(url), 'https://feeds.meteoalarm.org/feeds/meteoalarm-legacy-atom-france');
    assert.equal(options.headers.apikey, undefined);
    return new Response(flux([{ evenement: 'Severe wind warning', couleur: 'Orange' }]),
      { headers: { 'content-type': 'application/atom+xml' } });
  } });
  assert.deepEqual(await lire(), [{ code: 1, phenomene: 'Vent', niveau: 'orange' }]);
  assert.equal(appels, 2);
});

test('la vigilance refuse la redirection, le mauvais type, la réponse trop grande et les erreurs', async () => {
  for (const construire of [
    () => new Response(null, { status: 301, headers: { location: 'https://example.test/' } }),
    () => new Response(JSON.stringify(carte()), { headers: { 'content-type': 'text/plain' } }),
    () => new Response(' '.repeat(1_048_577), { headers: { 'content-type': 'application/json' } }),
    () => { throw new Error('détail confidentiel'); },
  ]) {
    const journaux = [];
    const lire = creerVigilance({ jeton: 'jeton-test', appeler: construire, horloge: () => date, journal: (x) => journaux.push(x) });
    assert.equal(await lire(), null);
    assert.equal(journaux[0], '[meteo] vigilance Météo-France indisponible');
    assert.match(journaux[1], /^\[meteo\] vigilance publique indisponible : flux MeteoAlarm (injoignable|illisible)$/);
    assert.ok(!journaux.join(' ').includes('confidentiel'));
  }
});

// Régression : sur l’instance réelle, « vigilance publique indisponible » apparaissait quand le flux MeteoAlarm
// n’avait pas été régénéré depuis 2 h, sans distinguer un flux en retard d’un flux injoignable.
test('flux MeteoAlarm : en retard accepté, périmé et injoignable distingués dans le journal', async (t) => {
  const reponse = (xml) => () => new Response(xml, { headers: { 'content-type': 'application/atom+xml' } });
  const cas = [
    { nom: 'à jour', appeler: reponse(flux([{ evenement: 'Severe wind warning', couleur: 'Orange' }], date - 30 * 60_000)),
      alertes: [{ code: 1, phenomene: 'Vent', niveau: 'orange' }], journaux: [] },
    { nom: 'inchangé depuis 3 h', appeler: reponse(flux([{ evenement: 'Severe wind warning', couleur: 'Orange' }], date - 3 * 3_600_000)),
      alertes: [{ code: 1, phenomene: 'Vent', niveau: 'orange' }],
      journaux: ['[meteo] flux de vigilance publique en retard : dernière mise à jour il y a 3 h'] },
    { nom: 'figé depuis 13 h', appeler: reponse(flux([], date - 13 * 3_600_000)), alertes: null,
      journaux: ['[meteo] vigilance publique indisponible : flux MeteoAlarm périmé (dernière mise à jour il y a 13 h)'] },
    { nom: 'injoignable', appeler: () => { throw new TypeError('fetch failed'); }, alertes: null,
      journaux: ['[meteo] vigilance publique indisponible : flux MeteoAlarm injoignable'] },
    { nom: 'erreur HTTP', appeler: () => new Response('panne', { status: 503, headers: { 'content-type': 'text/html' } }), alertes: null,
      journaux: ['[meteo] vigilance publique indisponible : flux MeteoAlarm injoignable'] },
    { nom: 'contenu illisible', appeler: reponse('<feed xmlns="http://www.w3.org/2005/Atom"></feed>'), alertes: null,
      journaux: ['[meteo] vigilance publique indisponible : flux MeteoAlarm illisible'] },
  ];
  for (const c of cas) await t.test(c.nom, async () => {
    const journaux = [];
    const lire = creerVigilance({ appeler: c.appeler, horloge: () => date, journal: (x) => journaux.push(x) });
    assert.deepEqual(await lire(), c.alertes);
    assert.deepEqual(journaux, c.journaux);
  });
});

test('flux en retard : une alerte échue n’est jamais retenue', () => {
  const ancien = flux([{ evenement: 'Severe wind warning', couleur: 'Orange', debut: date - 6 * 3_600_000, fin: date - 60_000 }], date - 5 * 3_600_000);
  assert.deepEqual(analyserFluxMeteoAlarm(ancien, date), { alertes: [], ageMs: 5 * 3_600_000 });
  assert.equal(analyserFluxMeteoAlarm(flux([], date - 13 * 3_600_000), date).erreur, 'perime');
});

test('le centre conserve seulement les nouvelles vigilances orange et rouge', (t) => {
  const db = new DatabaseSync(':memory:');
  t.after(() => db.close());
  const enregistrer = (alertes, instant = date, reglages = {}) => enregistrerVigilance(db, alertes, instant, reglages);
  enregistrer([jaune]);
  enregistrer([orange]);
  enregistrer(null);
  enregistrer([orange], date + 1);
  enregistrer([rouge], date + 2);
  enregistrer([orange], date + 3);
  enregistrer([], date + 4);
  enregistrer([rouge], date + 5, { alertesPortail: { autoriser: false } });
  enregistrer([], date + 6);
  enregistrer([orange], date + 7);
  assert.deepEqual(creerCentreNotifications(db).lire(date + 7).map(({ date, gravite, type }) => [date, gravite, type]), [
    [date + 7, 'avertissement', 'vigilance'], [date + 2, 'critique', 'vigilance'], [date, 'avertissement', 'vigilance'],
  ]);
});
