import assert from 'node:assert/strict';
import test from 'node:test';
import { creerSourcesPrivees } from '../server/prive/sources/index.js';
import { installerDom } from './dom-minimal.mjs';
import { carteServiceMoyen } from '../web/public/widgets-services.js';
import { formatMesure } from '../web/public/mesures-widget.js';
import { jourParis, decalerJour } from '../server/sources/commun.js';

const CLE = 'cle-fictive-atelier-84';
const URL = 'http://service.invalid';
function sources(nom, reponses, appels) {
  return creerSourcesPrivees({
    env: { [nom.toUpperCase() + '_URL']: URL, [nom.toUpperCase() + '_API_KEY']: CLE },
    journal() {},
    async appelerHttp(adresse, options) {
      const u = new globalThis.URL(adresse);
      assert.equal(u.origin, URL);
      assert.equal(options.method, 'GET');
      assert.equal(options.redirect, 'error');
      assert.ok(options.signal);
      assert.equal(options.headers['X-Api-Key'], CLE);
      appels?.push(u.pathname + u.search);
      const rep = reponses[u.pathname];
      if (typeof rep === 'function') return rep(u, options);
      return rep === undefined ? new Response(null, { status: 404 }) : Response.json(rep);
    },
  });
}

test('Sonarr normalise la file et partage les sorties sur sept jours avec le Calendrier', async () => {
  const debut = jourParis();
  const privees = sources('sonarr', {
    '/api/v3/queue/details': [{ title: 'Épisode test', size: 3000, sizeleft: 1500, timeleft: '00:00:30', outputPath: '/volume/interne' }],
    '/api/v3/calendar': (u) => {
      assert.equal(u.searchParams.get('includeSeries'), 'true');
      return Response.json([1, 7].map((j) => ({
        airDateUtc: decalerJour(debut, j) + 'T12:00:00Z', title: 'Pilote', series: { title: 'Série test', id: 87 },
        seasonNumber: 1, episodeNumber: 2,
      })));
    },
    '/api/v3/health': [{ source: 'IndexerStatusCheck', type: 'error', message: 'Adresse http://service.invalid' }],
  });
  const resultat = await privees.lireServiceRiche('sonarr');
  assert.deepEqual(resultat.file, [{ titre: 'Épisode test', progression: 50, debit: 50, restant: 30 }]);
  assert.equal(resultat.sante.alertes, 1);
  assert.equal(resultat.sante.indexeurs, 1);
  assert.equal(resultat.sante.libre, null);
  assert.deepEqual(await privees.lire('sorties', 'sonarr'), { demo: false, elements: resultat.sorties });
  assert.equal(resultat.sorties.length, 1);
  assert.equal(resultat.sorties[0].date, decalerJour(debut, 1));
  assert.equal(resultat.sorties[0].type, 'serie');
  assert.doesNotMatch(JSON.stringify(resultat), /service\.invalid|volume\/interne|cle-fictive/);
});

test('les formats Sonarr partagent les compteurs du lecteur simple, y compris les zéros', async () => {
  let appelsFile = 0;
  const privees = sources('sonarr', {
    '/api/v3/queue': () => { appelsFile++; return Response.json({ totalRecords: 0 }); },
    '/api/v3/wanted/missing': { totalRecords: 0 },
    '/api/v3/calendar': [],
    '/api/v3/series': [],
  });
  const [compact, complet, simple] = await Promise.all([
    privees.lireServiceRiche('sonarr', { format: 'compact' }),
    privees.lireServiceRiche('sonarr'),
    privees.lire('service', 'sonarr'),
  ]);
  assert.deepEqual(compact.compteurs, [['Recherché', 0], ['Manquant', 0], ['En attente', 0], ['Séries', 0]]);
  assert.deepEqual(complet.compteurs, compact.compteurs);
  assert.deepEqual(simple.valeurs.map(({ libelle, valeur }) => [libelle, valeur]), compact.compteurs);
  assert.equal(appelsFile, 1);
});

const JOUR_MS = 86_400_000;

test('Sonarr calcule Manquant avec deux appels, même pour 150 séries', async () => {
  const appels = [];
  const avant = Date.now();
  const privees = sources('sonarr', {
    '/api/v3/wanted/missing': { totalRecords: 5 },
    '/api/v3/queue': { totalRecords: 1 },
    '/api/v3/series': Array.from({ length: 150 }, (_, i) => ({
      id: i + 1, monitored: true, statistics: { totalEpisodeCount: 20, episodeCount: 19, episodeFileCount: 18 },
    })),
    '/api/v3/calendar': (u) => {
      const debut = Date.parse(u.searchParams.get('start'));
      const fin = Date.parse(u.searchParams.get('end'));
      assert.ok(debut >= avant && debut <= Date.now());
      assert.equal(fin - debut, 365 * JOUR_MS);
      assert.equal(u.searchParams.get('unmonitored'), 'false');
      assert.equal(u.searchParams.get('includeSeries'), 'false');
      assert.ok(!u.searchParams.has('includeEpisodeImages') && !u.searchParams.has('includeEpisodeFile'));
      const episode = (date, champs) => ({ airDateUtc: new Date(date).toISOString(), monitored: true, hasFile: false, ...champs });
      return Response.json([
        ...Array.from({ length: 150 }, (_, i) => episode(i === 149 ? fin : debut + i + 1, { seriesId: i + 1 })),
        episode(debut), episode(debut - JOUR_MS), episode(fin + 1),
        episode(debut + JOUR_MS, { airDateUtc: null }),
        episode(debut + JOUR_MS, { monitored: false }),
        episode(debut + JOUR_MS, { hasFile: true }),
      ]);
    },
  }, appels);
  const { valeurs } = await privees.lire('service', 'sonarr');
  assert.deepEqual(valeurs.map(({ libelle, valeur }) => [libelle, valeur]),
    [['Recherché', 5], ['Manquant', 155], ['En attente', 1], ['Séries', 150]]);
  const chemins = appels.map((appel) => appel.startsWith('/api/v3/calendar?') ? '/api/v3/calendar' : appel);
  assert.deepEqual(chemins.toSorted(), [
    '/api/v3/calendar', '/api/v3/queue?page=1&pageSize=1', '/api/v3/series', '/api/v3/wanted/missing?page=1&pageSize=1',
  ]);
});

test('Sonarr évite le calendrier si les statistiques donnent un total exact pour toute la bibliothèque', async () => {
  const appels = [];
  const privees = sources('sonarr', {
    '/api/v3/wanted/missing': { totalRecords: 2 },
    '/api/v3/queue': { totalRecords: 0 },
    '/api/v3/series': [
      { monitored: true, statistics: { totalEpisodeCount: 10, episodeCount: 10, episodeFileCount: 8 } },
      { monitored: true, statistics: { totalEpisodeCount: 4, episodeFileCount: 4 } },
      { monitored: false },
    ],
  }, appels);
  const { valeurs } = await privees.lire('service', 'sonarr');
  assert.deepEqual(valeurs.map(({ libelle, valeur }) => [libelle, valeur]),
    [['Recherché', 2], ['Manquant', 2], ['En attente', 0], ['Séries', 3]]);
  assert.deepEqual(appels.toSorted(), [
    '/api/v3/queue?page=1&pageSize=1', '/api/v3/series', '/api/v3/wanted/missing?page=1&pageSize=1',
  ]);
});

test('Sonarr garde le total Wanted quand le calendrier est vide et les statistiques ne suffisent pas', async () => {
  const privees = sources('sonarr', {
    '/api/v3/wanted/missing': { totalRecords: 3 },
    '/api/v3/queue': { totalRecords: 0 },
    '/api/v3/series': [
      { monitored: true, statistics: { totalEpisodeCount: 5, episodeCount: 5, episodeFileCount: 2 } },
      { monitored: true, statistics: { totalEpisodeCount: 5, episodeCount: 3, episodeFileCount: 3 } },
    ],
    '/api/v3/calendar': [],
  });
  const { valeurs } = await privees.lire('service', 'sonarr');
  assert.deepEqual(valeurs.map(({ libelle, valeur }) => [libelle, valeur]),
    [['Recherché', 3], ['Manquant', 3], ['En attente', 0], ['Séries', 2]]);
});

test('Sonarr compte tout un calendrier volumineux sans le tronquer ni le recharger', async () => {
  const appels = [];
  const privees = sources('sonarr', {
    '/api/v3/wanted/missing': { totalRecords: 25 },
    '/api/v3/queue': { totalRecords: 0 },
    '/api/v3/series': [{ id: 1 }],
    '/api/v3/calendar': (u) => Response.json(Array.from({ length: 1800 }, (_, id) => ({
      id, monitored: true, hasFile: false,
      airDateUtc: new Date(Date.parse(u.searchParams.get('start')) + JOUR_MS).toISOString(),
      overview: 'Épisode de démonstration. '.repeat(9),
    }))),
  }, appels);
  const { valeurs } = await privees.lire('service', 'sonarr');
  assert.deepEqual(valeurs.find(({ libelle }) => libelle === 'Manquant'), { libelle: 'Manquant', valeur: 1825 });
  assert.equal(appels.filter((appel) => appel.startsWith('/api/v3/calendar?')).length, 1);
});

test('Sonarr distingue un calendrier trop volumineux, une panne et un total Wanted illisible', async () => {
  for (const [calendrier, wanted, recherches] of [
    [() => new Response(null, { status: 503 }), { totalRecords: 3 }, 3],
    [() => Response.json([{ overview: 'x'.repeat(1024 * 1024) }]), { totalRecords: 3 }, 3],
    [[], {}, null],
  ]) {
    const privees = sources('sonarr', {
      '/api/v3/wanted/missing': wanted,
      '/api/v3/queue': { totalRecords: 0 },
      '/api/v3/series': [{ id: 1 }],
      '/api/v3/calendar': calendrier,
    });
    const { compteurs } = await privees.lireServiceRiche('sonarr', { format: 'compact' });
    assert.deepEqual(compteurs, [['Recherché', recherches], ['Manquant', null], ['En attente', 0], ['Séries', 1]]);
  }
});

test('Sonarr interrompt la lecture du calendrier à l’échéance sans perdre les autres valeurs', async (t) => {
  const echeance = new AbortController();
  const appels = [];
  const delai = t.mock.method(AbortSignal, 'timeout', () => echeance.signal);
  const privees = sources('sonarr', {
    '/api/v3/wanted/missing': { totalRecords: 3 },
    '/api/v3/queue': { totalRecords: 0 },
    '/api/v3/series': [{ id: 1 }],
    '/api/v3/calendar': (_url, { signal }) => new Promise((_resolve, reject) => {
      signal.addEventListener('abort', () => reject(signal.reason), { once: true });
      echeance.abort(new DOMException('Échéance de test', 'TimeoutError'));
    }),
  }, appels);
  const { valeurs } = await privees.lire('service', 'sonarr');
  assert.deepEqual(valeurs.map(({ libelle, valeur }) => [libelle, valeur]),
    [['Recherché', 3], ['Manquant', null], ['En attente', 0], ['Séries', 1]]);
  assert.equal(appels.filter((appel) => appel.startsWith('/api/v3/calendar?')).length, 1);
  assert.ok(echeance.signal.aborted);
  assert.deepEqual(delai.mock.calls.map(({ arguments: args }) => args), [[4000]]);
});

test('la configuration Boutique de Radarr partage le résumé entre les formats', async () => {
  const privees = sources('radarr', {});
  const appels = [];
  const config = {
    url: 'http://boutique.invalid', cle: CLE,
    async lireJson(adresse) {
      const url = new globalThis.URL(adresse);
      assert.equal(url.origin, 'http://boutique.invalid');
      appels.push(url.pathname);
      if (url.pathname === '/api/v3/queue/status') return { totalCount: 0 };
      if (url.pathname === '/api/v3/movie') return [{ monitored: true, hasFile: false, isAvailable: true }];
      return [];
    },
  };
  const [compact, complet] = await Promise.all([
    privees.lireServiceRiche('radarr', { format: 'compact', config }),
    privees.lireServiceRiche('radarr', { config }),
  ]);
  assert.equal(compact.demo, false);
  assert.deepEqual(compact.compteurs, [['Recherché', 1], ['Manquant', 1], ['En attente', 0], ['Films', 0]]);
  assert.deepEqual(complet.compteurs, compact.compteurs);
  assert.equal(appels.filter((chemin) => chemin === '/api/v3/movie').length, 1);
  assert.equal(appels.filter((chemin) => chemin === '/api/v3/queue/status').length, 1);
  assert.ok(!appels.includes('/api/v3/diskspace'));
});

test('Radarr conserve les compteurs indépendants quand la disponibilité ou la file manque', async () => {
  const partiel = await sources('radarr', {
    '/api/v3/movie': [{ monitored: true, hasFile: false }, { monitored: false, hasFile: true }],
  }).lireServiceRiche('radarr');
  assert.deepEqual(partiel.compteurs, [['Recherché', null], ['Manquant', 1], ['En attente', null], ['Films', 1]]);
  const vide = await sources('radarr', {
    '/api/v3/movie': [], '/api/v3/queue/status': { totalCount: 0 },
  }).lireServiceRiche('radarr');
  assert.deepEqual(vide.compteurs.map(([, v]) => v), [0, 0, 0, 0]);
  const panne = await sources('radarr', {}).lireServiceRiche('radarr');
  assert.deepEqual(panne.compteurs.map(([, v]) => v), [null, null, null, null]);
});

test('Prowlarr additionne les deux orthographes et préfère le champ officiel lorsqu’ils coexistent', async () => {
  const privees = sources('prowlarr', {
    '/api/v1/indexerstats': { indexers: [
      { numberOfGrabs: 1, numberOfQueries: 9, numberOfFailedGrabs: 2, numberOfFailedQueries: 3, numberOfFailGrabs: 90 },
      { numberOfGrabs: 2, numberOfQueries: 8, numberOfFailGrabs: 4, numberOfFailQueries: 5 },
    ] },
    '/api/v1/health': [],
    '/api/v1/indexerstatus': [{ indexerId: 65, disabledTill: '2099-01-01T00:00:00Z' }, { indexerId: 66, disabledTill: '2000-01-01T00:00:00Z' }],
  });
  const service = await privees.lire('service', 'prowlarr');
  assert.deepEqual(service.valeurs.map(({ valeur }) => valeur), [3, 17, 6, 8]);
  const riche = await privees.lireServiceRiche('prowlarr');
  assert.deepEqual(riche.sante, { alertes: 0, indexeurs: 1, libre: null });
});

test('Seerr conserve uniquement le titre, une forme courte du demandeur et la date', async () => {
  const privees = sources('seerr', {
    '/api/v1/request/count': { pending: 2, processing: 4, available: 12, approved: 9 },
    '/api/v1/issue/count': { open: 3, closed: 5 },
    '/api/v1/request': { results: [
      { type: 'movie', media: { tmdbId: 11 }, requestedBy: { id: 18, displayName: 'Camille Exemple', email: 'p@example.test' }, createdAt: '2026-11-24T09:00:00Z' },
      { type: 'tv', media: { tmdbId: 12 }, requestedBy: { displayName: 'p@example.test' }, createdAt: '2026-11-24T12:00:00Z' },
    ] },
    '/api/v1/movie/11': { title: 'Le film', externalIds: { imdbId: 'tt123' } },
    '/api/v1/tv/12': { name: 'La série' },
  });
  const s = await privees.lireServiceRiche('seerr');
  assert.deepEqual(s.compteurs, { attente: 2, cours: 4, disponibles: 12, problemes: 3 });
  assert.deepEqual(s.demandes, [
    { titre: 'Le film', demandeur: 'Camille', date: '2026-11-24' },
    { titre: 'La série', demandeur: '', date: '2026-11-24' },
  ]);
  assert.doesNotMatch(JSON.stringify(s), /email|tmdb|tt123|@example/);
});

test('Radarr distingue les dates cinéma, numérique et physique, avec une file vide lisible', async () => {
  const date = jourParis();
  const privees = sources('radarr', {
    '/api/v3/queue/details': [],
    '/api/v3/calendar': [{ title: 'Film test', inCinemas: date, digitalRelease: decalerJour(date, 1),
      physicalRelease: decalerJour(date, 2) }],
    '/api/v3/health': [],
  });
  const data = await privees.lireServiceRiche('radarr');
  assert.deepEqual(data.file, []);
  assert.deepEqual(data.sorties.map(({ detail }) => detail), ['Au cinéma', 'En numérique', 'En physique']);
  assert.equal(data.sante.libre, null);
});

test('Gluetun relève le port transféré et sait lire la route historique', async () => {
  const privees = sources('gluetun', {
    '/v1/vpn/status': { status: 'running' },
    '/v1/publicip/ip': { public_ip: '203.0.113.47', region: 'Bretagne', country: 'France' },
    '/v1/openvpn/portforwarded': { port: 42001 },
  });
  const rep = await privees.lire('service', 'gluetun');
  assert.deepEqual(rep.valeurs.map(({ libelle, valeur }) => [libelle, valeur]), [
    ['IP publique', '203.0.113.47'], ['Région', 'Bretagne'], ['Pays', 'France'], ['Port ouvert', 42001],
  ]);
});

test('qBittorrent présente le ratio global et le temps restant du transfert le plus rapide', async () => {
  const privees = creerSourcesPrivees({
    env: { QBITTORRENT_URL: URL, QBITTORRENT_API_KEY: CLE }, journal() {},
    async appelerHttp(adresse, options) {
      assert.equal(options.method, 'GET');
      assert.equal(options.headers.authorization, 'Bearer ' + CLE);
      if (adresse === URL + '/api/v2/sync/maindata?rid=0') return Response.json({ server_state: { global_ratio: '2.35' } });
      assert.equal(adresse, URL + '/api/v2/torrents/info');
      return Response.json([
        { name: 'Sans estimation', progress: 0.5, dlspeed: 20, upspeed: 1, ratio: 0.5, eta: 8640000 },
        { name: 'Actif', progress: 0.8, dlspeed: 200, upspeed: 12, ratio: 1.25, eta: 120 },
      ]);
    },
  });
  const { transfert, torrents } = await privees.lire('service', 'qbittorrent');
  assert.deepEqual(transfert, { ratio: 2.35, restant: 120 });
  assert.equal(torrents[1].restant, null);
});

test('le rendu des services masque les mesures sans valeur et conserve zéro', t => {
  installerDom();
  globalThis.requestAnimationFrame = () => {};
  t.after(() => { delete globalThis.document; delete globalThis.requestAnimationFrame; });
  const outils = { formater: formatMesure, cellule: (libelle, texte) => {
    const cellule = document.createElement('span');
    cellule.textContent = libelle + ' ' + texte;
    return cellule;
  } };
  const afficher = transfert => carteServiceMoyen({ label: 'qBittorrent', config: { service: 'qbittorrent' } },
    { w: 4, h: 2 }, outils, {
      valeurs: [{ libelle: 'En partage', valeur: 0 }, { libelle: 'Réception', valeur: null }, { libelle: 'Envoi', valeur: '—' }],
      transfert,
    }).textContent;
  assert.equal(afficher(), 'qBittorrentEn partage 0');
  assert.equal(afficher({ ratio: 0, restant: 120 }), 'qBittorrentEn partage 0Ratio 0Temps restant 2 min');
});

test('Machines combine les lecteurs de supervision et les points historiques avec leurs trous', async () => {
  const { presenterMachines } = await import('../server/supervision/machines.js');
  const { PAS } = await import('../server/supervision/stockage.js');
  const fin = 6_000_000;
  const nexus = { demo: false, mesures: [{ libelle: 'RAM', valeur: 43 }, { libelle: 'Démarrage', valeur: fin - 600_000 }] };
  const synology = { demo: false, mesures: [{ libelle: 'Temp. NAS', valeur: 59, etat: 'attention' }],
    volumes: [{ position: 1, total: 100, utilise: 95, etat: 'ok' }] };
  const data = presenterMachines([nexus, synology], [
    { date: fin - 3 * PAS, valeurs: JSON.stringify({ cpu: 15, nas_volume: 92 }) },
    { date: fin - PAS, valeurs: JSON.stringify({ cpu: 20, nas_volume: 93 }) },
  ], fin, { historique: true });
  assert.equal(data.machines[0].duree, 600);
  assert.equal(data.machines[0].cpu, 20);
  assert.equal(data.machines[1].disque, 95);
  assert.equal(data.machines[1].etat, 'attention');
  assert.deepEqual(data.courbes.nexus.points.at(-3).valeurs, [null, null]);
  assert.equal(data.courbes.synology.points.at(-2).valeurs[0], 93);
});

test('les routes enrichies utilisent l’écoute d’administration et une session', async (t) => {
  const { creerApplication } = await import('../server/index.js');
  const { mkdtemp, rm } = await import('node:fs/promises');
  const { join } = await import('node:path');
  const { tmpdir } = await import('node:os');
  const dossierDonnees = await mkdtemp(join(tmpdir(), 'nexus-recette-widgets-'));
  t.after(() => rm(dossierDonnees, { recursive: true, force: true }));
  const app = creerApplication({ dossierDonnees, env: { DEV: '1' }, journal() {} });
  const session = app.auth.creerSession();
  const routes = ['service-riche/sonarr', 'machines?format=compact'];
  const lire = (serveur, route, connecte = false) => new Promise((resolve, reject) => {
    const req = { url: '/admin/api/prive/' + route, method: 'GET', socket: { remoteAddress: '127.0.0.1' },
      headers: { host: 'localhost', ...(connecte ? { cookie: app.auth.nomCookie + '=' + session.jeton } : {}) } };
    let statut;
    const res = { setHeader() {}, writeHead(code) { statut = code; }, end(corps) { resolve({ statut, data: JSON.parse(corps) }); } };
    serveur.listeners('request')[0](req, res).catch(reject);
  });
  for (const route of routes) {
    assert.equal((await lire(app.publique, route, true)).statut, 404);
    assert.equal((await lire(app.admin, route)).statut, 401);
    const { statut, data } = await lire(app.admin, route, true);
    assert.equal(statut, 200);
    assert.equal(data.demo, true);
  }
  assert.equal((await lire(app.admin, 'service-riche/constructor', true)).statut, 404);
  assert.equal((await lire(app.admin, 'machines?format=compact&format=complet', true)).statut, 400);
});

test('la Boutique propose les formats prévus et une disposition ancienne conserve ses cartes', async () => {
  const { creerBoutique } = await import('../server/prive/boutique.js');
  const { valider, projectionPublique } = await import('../server/disposition.js');
  const { FORMATS_SERVICES, FORMATS_MACHINES } = await import('../web/public/services-modele.js');
  const { mkdtemp, rm } = await import('node:fs/promises');
  const { join } = await import('node:path');
  const { tmpdir } = await import('node:os');
  const dossier = await mkdtemp(join(tmpdir(), 'nexus-boutique-widgets-'));
  try {
    const catalogue = await creerBoutique({ dossier, env: {} }).lister();
    for (const [nom, formats] of Object.entries({ ...FORMATS_SERVICES, 'prive-machines': FORMATS_MACHINES })) {
      const fiche = catalogue.find(({ id }) => id === nom);
      assert.deepEqual(fiche.tailles, formats);
      if (nom !== 'plex') assert.ok(fiche.apercuRiche);
    }
    assert.ok(catalogue.find(({ id }) => id === 'cloudflared').tailles.some(([w, h]) => w === 2 && h === 2));
    assert.deepEqual(catalogue.find(({ id }) => id === 'plex').tailles, [[4, 2], [2, 2]]);
    const sonarr = catalogue.find(({ id }) => id === 'sonarr').apercuRiche;
    assert.deepEqual(sonarr.compteurs, [['Recherché', 7], ['Manquant', 12], ['En attente', 2], ['Séries', 87]]);
    assert.ok(['cpu', 'memoire', 'rx', 'tx'].every((champ) => Number.isFinite(sonarr.conteneur[champ])));
    const brut = { version: 3, rev: 1, apps: {}, dock: [], widgets: {
      prowlarr: { type: 'prive-catalogue', label: 'Prowlarr', config: { service: 'prowlarr' } },
      cloudflare: { type: 'prive-conteneur', label: 'Cloudflare', config: { conteneur: 'cloudflare', service: 'cloudflare' } },
      machines: { type: 'prive-machines', label: 'Machines', config: {} },
    }, pages: [{ id: 'publique', elements: [] }, { id: 'privee', prive: true, elements: [
      { type: 'widget', id: 'prowlarr', col: 0, lig: 0, w: 4, h: 4 },
      { type: 'widget', id: 'cloudflare', col: 4, lig: 0, w: 4, h: 2 },
      { type: 'widget', id: 'machines', col: 8, lig: 0, w: 4, h: 6 },
    ] }] };
    const lecture = valider(brut, { lectureHistorique: true });
    assert.ok(lecture.ok, JSON.stringify(lecture.erreurs));
    assert.equal(lecture.disposition.pages[1].elements[0].h, 2);
    assert.equal(lecture.disposition.widgets.cloudflare.config.service, 'cloudflared');
    assert.ok(valider(lecture.disposition).ok);
    assert.deepEqual(Object.keys(projectionPublique(lecture.disposition).widgets), []);
    brut.pages[1].elements[2].w = 2;
    assert.equal(valider(brut, { lectureHistorique: true }).ok, false);
  } finally { await rm(dossier, { recursive: true, force: true }); }
});

test('Cloudflare compte les connexions sans publier l’identité du compte ou des connecteurs', async () => {
  const compte = '11111111111111111111111111111111';
  const tunnel = '22222222-2222-2222-2222-222222222222';
  const chemin = '/client/v4/accounts/' + compte + '/cfd_tunnel/' + tunnel;
  const privees = creerSourcesPrivees({
    env: { CLOUDFLARED_ACCOUNT_ID: compte, CLOUDFLARED_TUNNEL_ID: tunnel, CLOUDFLARED_TOKEN: CLE }, journal() {},
    async appelerHttp(adresse, { method, redirect, signal, headers }) {
      const u = new globalThis.URL(adresse);
      assert.equal(u.origin, 'https://api.cloudflare.com');
      assert.equal(method, 'GET');
      assert.equal(redirect, 'error');
      assert.ok(signal);
      assert.equal(headers.Authorization, 'Bearer ' + CLE);
      if (u.pathname === chemin) return Response.json({ success: true, result: { id: tunnel, status: 'healthy' } });
      assert.equal(u.pathname, chemin + '/connections');
      return Response.json({ success: true, result: [
        { id: 'interne-1', conns: [{ origin_ip: '::ffff:c0a8:0101' }, { origin_ip: '192.0.2.12' }] },
        { id: 'interne-2', conns: [{ origin_ip: '192.0.2.12' }] },
      ] });
    },
  });
  const donnees = await privees.lire('service', 'cloudflared');
  assert.equal(donnees.valeurs.find(({ libelle }) => libelle === 'Connexions').valeur, 3);
  assert.equal(donnees.valeurs.find(({ libelle }) => libelle === 'IP publique').valeur, '192.0.2.12');
  assert.doesNotMatch(JSON.stringify(donnees), /interne-|22222222|11111111|cle-fictive|c0a8/);
});

test('la liste Seerr signale séparément une panne et une absence de demandes', async () => {
  const base = { '/api/v1/request/count': { pending: 0, processing: 1, available: 10 }, '/api/v1/issue/count': { open: 0 } };
  const panne = await sources('seerr', base).lireServiceRiche('seerr');
  assert.equal(panne.demandes, null);
  assert.equal(panne.compteurs.cours, 1);
  const vide = await sources('seerr', { ...base, '/api/v1/request': { results: [] } }).lireServiceRiche('seerr');
  assert.deepEqual(vide.demandes, []);
});

test('les mesures des widgets Docker sont facultatives et limitées aux trois choix', async () => {
  const { valider } = await import('../server/disposition.js');
  const brute = { version: 3, rev: 1, apps: {}, dock: [], pages: [
    { id: 'publique', elements: [] },
    { id: 'privee', prive: true, elements: [{ type: 'widget', id: 'service', col: 2, lig: 3, w: 4, h: 2 }] },
  ], widgets: {} };
  for (const type of ['prive-conteneur', 'prive-catalogue']) {
    const config = { service: 'sonarr', conteneur: 'sonarr', ...(type === 'prive-conteneur' ? { reseau: 'debit' } : {}) };
    brute.widgets.service = { type, label: 'Sonarr', config };
    const historique = valider(brute, { lectureHistorique: true });
    assert.ok(historique.ok, JSON.stringify(historique.erreurs));
    assert.deepEqual(historique.disposition.widgets.service.config, config);
    assert.deepEqual(historique.disposition.pages[1].elements, brute.pages[1].elements);
    for (const mesures of ['toutes', 'service', 'conteneur']) {
      config.mesures = mesures;
      const resultat = valider(brute);
      assert.ok(resultat.ok, JSON.stringify(resultat.erreurs));
      assert.deepEqual(resultat.disposition.widgets.service.config, config);
      assert.deepEqual(valider(resultat.disposition, { lectureHistorique: true }).disposition, resultat.disposition);
    }
    for (const mesures of ['autre', null, ['service'], { mode: 'service' }]) {
      config.mesures = mesures;
      assert.ok(valider(brute).erreurs.some((erreur) => /mesures affichées/.test(erreur)));
    }
  }
});
