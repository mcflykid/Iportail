import { creerEnedis } from '../../server/prive/sources/enedis.js';

const pdl = '12345678901234';
const mesure = (date, value) => ({ date, value: String(value) });
const releves = (unit, interval_reading) => ({ meter_reading: { reading_type: { unit }, interval_reading } });
const json = (corps, status = 200) =>
  new Response(JSON.stringify(corps), { status, headers: { 'Content-Type': 'application/json' } });

export const maintenantEnedis = Date.parse('2026-11-27T12:00:00Z');

export const casCollecteEnedis = [
  {
    nom: 'courbe disponible', statut: 200, courbeVisible: true, journalAttendu: [],
    points: ['21:00', '21:30', '22:00', '22:30'].map((heure, index) =>
      mesure(`2026-11-26 ${heure}:00`, 800 + index * 100)),
  },
  { nom: 'courbe vide', statut: 200, points: [], courbeVisible: false,
    journalAttendu: ['[enedis] courbe détaillée vide'], messageAttendu: 'Courbe horaire indisponible (à activer chez Enedis).' },
  { nom: 'refus du fournisseur', statut: 403, points: [], courbeVisible: false,
    journalAttendu: ['[enedis] courbe détaillée refusée (HTTP 403)'],
    messageAttendu: 'Courbe horaire refusée par Enedis : renouvelez l’accès sur MyElectricalData.' },
  { nom: 'fournisseur indisponible', statut: 503, points: [], courbeVisible: false,
    journalAttendu: ['[enedis] courbe détaillée indisponible (HTTP 503)'], messageAttendu: 'Courbe horaire momentanément indisponible.' },
];

export function creerLecteurEnedisFictif({ statut, points }, journal = () => {}) {
  return creerEnedis({
    ENEDIS_PDL: pdl,
    MYELECTRICALDATA_CLIENT_ID: 'identifiant-client-test',
    MYELECTRICALDATA_CLIENT_SECRET: 'secret-local-test-abcdefghijkl',
  }, {
    journal,
    horloge: () => maintenantEnedis,
    appeler: async ({ pathname }) => {
      if (pathname === '/api/accounts/token') return json({ access_token: 'jeton-local-de-test', expires_in: 3600 });
      if (pathname.includes('/consumption/daily/')) return json(releves('Wh', [mesure('2026-11-26', 10000)]));
      if (pathname.includes('/consumption/detail/')) {
        return statut === 200 ? json(releves('W', points)) : json({ detail: 'detail-fournisseur-' + pdl }, statut);
      }
      if (pathname.includes('/power/')) return json(releves('VA', [mesure('2026-11-26', 5100)]));
      if (pathname.includes('/contract/')) return json({ usage_points: [{ contracts: { subscribed_power: 6000 } }] });
      throw new Error('Route fictive inattendue');
    },
  });
}
