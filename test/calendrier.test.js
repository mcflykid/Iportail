import { chargerInterface } from './charger-interface.mjs';
import assert from 'node:assert/strict';
import test from 'node:test';
import { Readable } from 'node:stream';

import { creerSourcesPrivees } from '../server/prive/sources/index.js';
import { periodeCalendrier } from '../server/prive/sources/services-riches.js';

const debut = '2026-11-24', fin = '2026-11-28';
const fenetre = { debut, fin };
const HOTE = 'http://exemple.invalid';
const CLE = 'cle-fictive-tache-79';

test('la période est civile, stricte, et limitée à 90 jours', () => {
  const lire = (query) => periodeCalendrier(new URLSearchParams(query));
  assert.deepEqual(lire('debut=2024-02-29&fin=2024-05-29'), { debut: '2024-02-29', fin: '2024-05-29' });
  for (const query of [
    'debut=2024-02-29&fin=2024-05-30', 'debut=2026-02-29&fin=2026-03-02',
    'debut=2026-11-24&fin=2026-11-24', 'debut=2026-11-24', 'debut=x&debut=y&fin=z',
    'debut=2026-11-24&fin=2026-11-28&url=autre',
  ]) assert.equal(lire(query), null);
});

test('le calendrier agrège les sources privées, filtre la fenêtre et met les lectures en commun', async (t) => {
  t.mock.timers.enable({ apis: ['Date'], now: new Date('2026-11-24T12:00:00Z') });
  const appels = [];
  const lignes = {
    'sonarr/api/v3/calendar': [23, 24, 25, 26, 27].map((jour, id) => ({
      id, airDateUtc: `2026-11-${jour}T23:30:00Z`, series: { title: 'Série' }, title: 'Épisode',
      hasFile: id === 0, seasonNumber: 1, episodeNumber: id,
    })),
    'sonarr/api/v3/queue/details': [{ episodeId: 1, title: 'interne', outputPath: '/volume/prive' }],
    'radarr/api/v3/calendar': [
      { id: 33, title: 'Film', digitalRelease: '2026-11-25', physicalRelease: fin, hasFile: false },
      { id: 34, title: CLE, digitalRelease: '2026-11-25' },
    ],
    'radarr/api/v3/queue/details': [],
    'seerr/api/v1/request': { results: [
      { createdAt: '2026-11-26T08:00:00Z', type: 'movie', media: { tmdbId: 77, status: 3 },
        requestedBy: { displayName: 'Nom Confidentiel', email: 'cache@example.test' } },
      { createdAt: '2026-11-20T08:00:00Z', type: 'tv', media: { tmdbId: 78 } },
    ] },
    'seerr/api/v1/movie/77': { title: 'Demande test' },
  };
  const privees = creerSourcesPrivees({
    env: Object.fromEntries(['sonarr', 'radarr', 'seerr'].flatMap((nom) => [
      [nom.toUpperCase() + '_URL', HOTE + '/' + nom], [nom.toUpperCase() + '_API_KEY', CLE],
    ])), journal() {},
    async appelerHttp(url, options) {
      const u = new URL(url);
      assert.equal(u.origin, HOTE);
      assert.equal(options.method, 'GET');
      assert.equal(options.redirect, 'error');
      assert.equal(options.headers['X-Api-Key'], CLE);
      if (u.pathname.endsWith('/calendar')) {
        assert.equal(u.searchParams.get('start'), '2026-11-23');
        assert.equal(u.searchParams.get('end'), '2026-11-28');
      }
      appels.push(u.pathname.slice(1));
      return Response.json(lignes[u.pathname.slice(1)]);
    },
  });
  const [a, b] = await Promise.all([privees.lireCalendrier(fenetre), privees.lireCalendrier(fenetre)]);
  assert.deepEqual(a, b);
  assert.deepEqual(a.elements.map(({ date, heure, source, etat }) => [date, heure, source, etat]), [
    ['2026-11-24', '00:30', 'sonarr', 'telecharge'],
    ['2026-11-25', '', 'radarr', 'manquant'],
    ['2026-11-25', '00:30', 'sonarr', 'en-cours'],
    ['2026-11-26', '00:30', 'sonarr', 'manquant'],
    ['2026-11-26', '09:00', 'seerr', 'en-cours'],
    ['2026-11-27', '00:30', 'sonarr', 'manquant'],
  ]);
  assert.deepEqual(a.indisponibles, []);
  assert.doesNotMatch(JSON.stringify(a), /Confidentiel|cache@example|volume|exemple\.invalid|cle-fictive|tmdb/);
  assert.equal(appels.length, 6);
  t.mock.timers.tick(599_999);
  await privees.lireCalendrier(fenetre);
  assert.equal(appels.length, 6);
  t.mock.timers.tick(1);
  // Expiré : l'ancienne version est servie aussitôt, la relecture part en arrière-plan (26/11/2026).
  assert.deepEqual(await privees.lireCalendrier(fenetre), a);
  for (let i = 0; i < 20 && appels.length < 12; i++) await new Promise((r) => setImmediate(r));
  assert.equal(appels.length, 12);
});

test('la route datée exige une session, accepte les accès Boutique et conserve la route courte', async (t) => {
  const { creerApplication } = await import('../server/index.js');
  const { mkdtemp, rm } = await import('node:fs/promises');
  const { tmpdir } = await import('node:os');
  const { join } = await import('node:path');
  const dossierDonnees = await mkdtemp(join(tmpdir(), 'nexus-calendrier-'));
  t.after(() => rm(dossierDonnees, { recursive: true, force: true }));
  const appels = [];
  const app = creerApplication({ dossierDonnees, env: { DEV: '1' }, journal() {},
    transportBoutique: { async lireJson(adresse, options) {
      const u = new URL(adresse);
      assert.equal(u.origin, HOTE);
      assert.equal(options.headers['X-Api-Key'], CLE);
      appels.push(u.pathname);
      return u.pathname.endsWith('calendar') ? [{ title: 'Film configuré', digitalRelease: debut, hasFile: true }] : [];
    } },
  });
  const cookie = app.auth.nomCookie + '=' + app.auth.creerSession().jeton;
  const { csrf } = app.auth.session({ headers: { cookie } });
  const cible = '/admin/api/prive/sorties';
  const chemin = cible + '?' + new URLSearchParams(fenetre);
  function reponse(serveur, url, { connecte = true, method = 'GET', payload } = {}) {
    return new Promise((resolve, reject) => {
      const req = Object.assign(payload ? Readable.from([Buffer.from(JSON.stringify(payload))]) : {}, {
        url, method, socket: { remoteAddress: '127.0.0.1' }, headers: { host: 'localhost',
          ...(connecte ? { cookie, 'x-csrf': csrf } : {}),
          ...(method === 'POST' ? { origin: 'http://localhost', 'content-type': 'application/json' } : {}),
        },
      });
      let statut, entetes;
      const res = { setHeader() {}, writeHead(code, h) { statut = code; entetes = h; },
        end(corps) { resolve({ statut, entetes, data: JSON.parse(corps) }); } };
      serveur.listeners('request')[0](req, res).catch(reject);
    });
  }
  assert.equal((await reponse(app.publique, chemin)).statut, 404);
  assert.equal((await reponse(app.admin, chemin, { connecte: false })).statut, 401);
  assert.equal((await reponse(app.admin, cible + '?fin=' + fin)).statut, 400);
  assert.equal((await reponse(app.admin, chemin, { method: 'POST' })).statut, 405);
  assert.notEqual((await reponse(app.admin, cible)).statut, 200);   // sans période : la route ne répond plus
  assert.equal((await reponse(app.admin, chemin)).data.demo, true);
  assert.equal((await reponse(app.admin, '/admin/api/prive/boutique/acces/radarr',
    { method: 'POST', payload: { champs: { url: HOTE, cle: CLE } } })).statut, 200);
  const { statut, entetes, data } = await reponse(app.admin, chemin);
  assert.equal(statut, 200);
  assert.equal(entetes['Cache-Control'], 'no-store, private');
  assert.deepEqual(data, { demo: false, indisponibles: [], elements: [
    { date: debut, heure: '', titre: 'Film configuré', detail: 'En numérique', type: 'film', source: 'radarr', etat: 'telecharge' },
  ] });
  assert.deepEqual(appels.sort(), ['/api/v3/calendar', '/api/v3/queue/details']);
});

test('une panne partielle signale la source, une source vide reste valide', async () => {
  const privees = creerSourcesPrivees({ env: {}, journal() {} });
  const lire = async (nom) => {
    if (nom === 'sonarr') throw new Error('Détails internes');
    return nom === 'seerr' ? null : [];
  };
  assert.deepEqual(await privees.lireCalendrier(fenetre, lire),
    { demo: false, elements: [], indisponibles: ['sonarr'] });
  await assert.rejects(privees.lireCalendrier(fenetre, async () => { throw new Error('Détails internes'); }),
    { statut: 503, message: 'Calendrier indisponible' });
});

test('l’icône Calendrier est autorisée sur une page publique (consultation) comme sur une page privée', async () => {
  const { valider, projectionPublique } = await import('../server/disposition.js');
  const icone = { type: 'systeme', id: 'calendrier', col: 0, lig: 0, w: 1, h: 1 };
  const brut = { version: 3, apps: {}, widgets: {}, dock: [], pages: [
    { id: 'publique', elements: [icone] }, { id: 'privee', prive: true, elements: [{ ...icone, col: 1 }] },
  ] };
  const r = valider(brut);
  assert.ok(r.ok, JSON.stringify(r.erreurs));
  assert.match(JSON.stringify(projectionPublique(r.disposition)), /calendrier/);
});

test('la grille commence le lundi et la fenêtre garde une semaine autour du mois', async () => {
  const { calendrierMois } = await chargerInterface('calendrier', 'calendrier.js');
  const fevrier = calendrierMois('2024-02-29');
  // La lecture couvre toute la grille affichée, jours grisés du mois suivant compris (ici jusqu’au 10 mars).
  assert.deepEqual(fevrier.fenetre, { debut: '2024-01-25', fin: '2024-03-11' });
  assert.equal(fevrier.jours[0], '2024-01-29');
  assert.ok(fevrier.jours.includes('2024-02-29'));
  // Six semaines toujours visibles (docs/DECISIONS.md) : mois de 6, 5 et 4 semaines.
  assert.equal(calendrierMois('2026-11-01').jours.length, 42);
  const decembre = calendrierMois('2026-12-01');
  assert.equal(decembre.jours.length, 42);
  assert.deepEqual([decembre.jours[0], decembre.jours.at(-1)], ['2026-11-30', '2027-01-10']);
  assert.equal(decembre.fenetre.fin, '2027-01-11');
  const fevrier2027 = calendrierMois('2027-02-01');
  assert.equal(fevrier2027.jours.length, 42);
  assert.deepEqual([fevrier2027.jours[0], fevrier2027.jours.at(-1)], ['2027-02-01', '2027-03-14']);
});
