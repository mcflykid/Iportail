import assert from 'node:assert/strict';
import { once } from 'node:events';
import { mkdtemp, rm, stat, writeFile } from 'node:fs/promises';
import { createServer } from 'node:http';
import { tmpdir } from 'node:os';
import { isDeepStrictEqual } from 'node:util';
import { join } from 'node:path';
import test from 'node:test';
import { creerProxyDocker } from '../server/docker-proxy.js';
import { creerApplication } from './serveur-fixture.mjs';
import { creerSourcesPrivees } from '../server/prive/sources/index.js';
import { creerQbittorrent } from '../server/prive/sources/qbittorrent.js';

const CLE = 'valeur-fictive-test';
const LISTE = '/containers/json?all=true';
const STATS = '/containers/plex/stats?stream=false&one-shot=true';

async function dossier(t) {
  const chemin = await mkdtemp(join(tmpdir(), 'nexus-p5-'));
  t.after(() => rm(chemin, { force: true, recursive: true }));
  return chemin;
}

async function fauxServeur(t, repondre, socket, { proxy = Boolean(socket) } = {}) {
  const appels = [];
  const serveur = createServer((req, res) => {
    appels.push({ url: req.url, methode: req.method, headers: req.headers });
    if (proxy) res.setHeader('X-Iportail-Docker-Proxy', '1');
    repondre(req, res);
  });
  if (socket) serveur.listen(socket);
  else serveur.listen(0, '127.0.0.1');
  await once(serveur, 'listening');
  t.after(() => new Promise((resolve) => {
    serveur.close(resolve);
    serveur.closeAllConnections();
  }));
  return { appels, adresse: socket || 'http://127.0.0.1:' + serveur.address().port };
}

function envoyerJson(res, donnees) {
  res.writeHead(200, { 'Content-Type': 'application/json' }).end(JSON.stringify(donnees));
}

function valeurs(...paires) {
  return paires.map(([libelle, valeur, unite]) => ({ libelle, valeur, ...(unite ? { unite } : {}) }));
}

test('la démonstration est disponible par source et le catalogue est fermé', async () => {
  const sources = creerSourcesPrivees({ env: {} });
  const demo = await sources.lire('conteneurs');
  assert.equal(demo.demo, true);
  assert.deepEqual(demo.elements.map(({ nom }) => nom), [
    'plex', 'kavita', 'tautulli', 'gluetun', 'qbittorrent', 'cross-seed', 'prowlarr', 'sonarr',
    'radarr', 'seerr', 'profilarr', 'agregarr', 'posterizarr',
    'portail',
  ]);
  assert.deepEqual(demo.elements.map(({ rx, tx }) => [rx, tx]).filter(([rx, tx]) => rx === null || tx === null), [[null, null]]);
  const posterizarr = demo.elements.find(({ nom }) => nom === 'posterizarr');
  assert.deepEqual([posterizarr.cpu, posterizarr.memoire, posterizarr.rx, posterizarr.tx], [null, null, null, null]);
  assert.ok(demo.elements.find(({ nom }) => nom === 'plex').rx >= 1_000_000);
  assert.equal((await sources.lire('service', 'plex')).demo, true);
  await assert.rejects(sources.lire('service', 'constructor'), { statut: 404 });
  await assert.rejects(sources.lire('service', '../plex'), { statut: 404 });
  await assert.rejects(sources.lire('inconnu'), { statut: 404 });
});

test('le client Docker bloque tout chemin hors liste blanche avant le transport', async () => {
  const { creerClientDocker } = await import('../server/prive/sources/docker.js');
  const appels = [];
  const lire = creerClientDocker('/test/socket-proxy.sock', async (requete) => appels.push(requete));
  const chemins = [
    '/containers/plex/json', '/containers/plex/logs', '/containers/plex/restart', '/containers/json',
    '/containers/json?all=true&extra=1', '/containers/plex/stats?stream=true&one-shot=true',
    '/containers/plex/stats?one-shot=true&stream=false', '/containers/..%2Fplex/stats?stream=false&one-shot=true',
    '//docker.invalid/containers/json?all=true', '/version',
  ];
  for (const chemin of chemins) await assert.rejects(lire(chemin));
  assert.equal(appels.length, 0);
  await lire(LISTE);
  await lire(STATS);
  assert.deepEqual(appels.map(({ path, method }) => [path, method]), [[LISTE, 'GET'], [STATS, 'GET']]);
  const direct = creerClientDocker('/var/run/docker.sock', async (requete) => appels.push(requete));
  await assert.rejects(direct(LISTE));
  assert.equal(appels.length, 2);
});

test('le client Docker refuse une socket brute même installée sous un autre nom', async t => {
  const { creerClientDocker } = await import('../server/prive/sources/docker.js');
  const socket = join(await dossier(t), 'nom-fictif.sock');
  await fauxServeur(t, (_req, res) => envoyerJson(res, []), socket, { proxy: false });
  await assert.rejects(creerClientDocker(socket)(LISTE), /Réponse Docker refusée/);
});

test('le socket Unix renvoie les seuls champs prévus et partage les demandes simultanées', async (t) => {
  const repertoire = await dossier(t);
  const socket = join(repertoire, 'proxy.sock');
  const moteur = join(repertoire, 'moteur.sock');
  const docker = await fauxServeur(t, (req, res) => {
    if (req.url === LISTE) return envoyerJson(res, [
      { Id: 'identifiant-interne', Names: ['/plex'], State: 'running', Status: 'Up 5 minutes (healthy)',
        Labels: { secret: CLE }, NetworkSettings: { IPAddress: '192.0.2.4' } },
      { Names: ['/arrete'], State: 'exited', Status: 'Exited (0)' },
      { Names: ['/../../interne'], State: 'running' },
    ]);
    assert.equal(req.url, STATS);
    envoyerJson(res, {
      cpu_stats: { cpu_usage: { total_usage: 200 }, system_cpu_usage: 2000, online_cpus: 2 },
      precpu_stats: { cpu_usage: { total_usage: 150 }, system_cpu_usage: 1000 },
      memory_stats: { usage: 2000, limit: 4000, stats: { inactive_file: 500 } },
    });
  }, moteur, { proxy: false });
  const proxy = creerProxyDocker({ socketMoteur: moteur }).listen(socket);
  await once(proxy, 'listening');
  t.after(() => new Promise(resolve => { proxy.close(resolve); proxy.closeAllConnections(); }));
  const sources = creerSourcesPrivees({ env: { DOCKER_SOCKET: socket } });
  const [premier, deuxieme] = await Promise.all([sources.lire('conteneurs'), sources.lire('conteneurs')]);
  assert.deepEqual(premier, deuxieme);
  assert.deepEqual(premier, { demo: false, elements: [
    { nom: 'arrete', etat: 'exited', sante: 'aucune', cpu: null, memoire: null, limiteMemoire: null, rx: null, tx: null, rxTotal: null, txTotal: null },
    { nom: 'plex', etat: 'running', sante: 'healthy', cpu: 10, memoire: 1500, limiteMemoire: 4000, rx: null, tx: null, rxTotal: null, txTotal: null },
  ] });
  assert.deepEqual(docker.appels.map(({ url, methode }) => [url, methode]), [[LISTE, 'GET'], [STATS, 'GET']]);
});

test('Docker borne les listes et calcule le CPU entre collectes one-shot', async (t) => {
  t.mock.timers.enable({ apis: ['Date'], now: 0 });
  const compteurs = [100, 112];
  const sources = creerSourcesPrivees({ env: { DOCKER_SOCKET: '/test/lecture.sock' }, appelerDocker: async ({ path }) => {
    if (path === LISTE) return [
      { Id: 'plex-1', Names: ['/plex'], State: 'running' },
      ...Array.from({ length: 101 }, (_, i) => ({ Names: ['/z' + i], State: 'exited' })),
    ];
    assert.equal(path, STATS);
    const total_usage = compteurs.shift();
    return { cpu_stats: { cpu_usage: { total_usage }, system_cpu_usage: total_usage * 20, online_cpus: 4 } };
  } });
  const premier = await sources.lire('conteneurs');
  assert.equal(premier.elements.length, 100);
  assert.equal(premier.elements[0].cpu, null);
  t.mock.timers.tick(15_000);
  // Le cache rend le relevé précédent et renouvelle en fond : on attend la fin de la collecte.
  await sources.lire('conteneurs');
  let cpu;
  for (let i = 0; i < 200; i++) {
    cpu = (await sources.lire('conteneurs')).elements[0].cpu;
    if (cpu === 20) break;
    await new Promise((r) => setTimeout(r, 5));
  }
  assert.equal(cpu, 20);
  assert.deepEqual(compteurs, []);
});

test('Docker calcule RX et TX entre les relevés de toutes les interfaces, sans débit trompeur après une coupure', async (t) => {
  const socket = join(await dossier(t), 'docker.sock');
  const interfaces = (rx1, tx1, rx2, tx2) => ({
    eth0: { rx_bytes: rx1, tx_bytes: tx1, mac_address: 'adresse-interne' },
    eth1: { rx_bytes: rx2, tx_bytes: tx2 },
  });
  const scenarios = [
    { seconde: 0, networks: interfaces(100, 300, 200, 400), attendu: [null, null, 300, 700] },
    { seconde: 2, networks: interfaces(1100, 2300, 1600, 1400), attendu: [1200, 1500, 2700, 3700] },
    // La hausse d’eth1 masque la remise à zéro d’eth0 si on regarde seulement le total.
    { seconde: 5, networks: interfaces(0, 0, 7600, 7400), attendu: [null, null, 7600, 7400] },
    { seconde: 8, networks: interfaces(300, 600, 7600, 7400), attendu: [100, 200, 7900, 8000] },
    { seconde: 10, attendu: [null, null, null, null] },
    { seconde: 12, networks: interfaces(500, 800, 7900, 7900), attendu: [null, null, 8400, 8700] },
    { seconde: 15, networks: interfaces(500, 800, 7900, 7900), attendu: [0, 0, 8400, 8700] },
    { seconde: 18, networks: interfaces(600, 900, 8000, 8000), identifiant: 'plex-recree', attendu: [null, null, 8600, 8900] },
    { seconde: 18, networks: interfaces(700, 950, 8200, 8100), identifiant: 'plex-recree', attendu: [null, null, 8900, 9050] },
    { seconde: 20, networks: { eth0: { rx_bytes: 800, tx_bytes: 1000 } }, identifiant: 'plex-recree', attendu: [null, null, 800, 1000] },
  ];
  let index = 0;
  const docker = await fauxServeur(t, (req, res) => {
    const { seconde, networks, identifiant } = scenarios[index];
    if (req.url === LISTE) return envoyerJson(res, [
      { Id: identifiant ?? 'plex-1', Names: ['/plex'], State: 'running' },
    ]);
    assert.equal(req.url, STATS);
    envoyerJson(res, { read: new Date(Date.UTC(2026, 10, 23, 12, 0, seconde)).toISOString(), networks });
  }, socket);
  t.mock.timers.enable({ apis: ['Date'], now: 0 });
  const sources = creerSourcesPrivees({ env: { DOCKER_SOCKET: socket } });
  for (const [rang, scenario] of scenarios.entries()) {
    const [rx, tx, rxTotal, txTotal] = scenario.attendu;
    const attendu = { nom: 'plex', etat: 'running', sante: 'aucune', cpu: null,
      memoire: null, limiteMemoire: null, rx, tx, rxTotal, txTotal };
    if (rang > 0) {
      index = rang;
      t.mock.timers.tick(15_000);
      await sources.lire('conteneurs');   // déclenche le renouvellement en fond
    }
    let plex;
    for (let i = 0; i < 200; i++) {
      ({ elements: [plex] } = await sources.lire('conteneurs'));
      if (isDeepStrictEqual(plex, attendu)) break;
      await new Promise((r) => setTimeout(r, 5));
    }
    assert.deepEqual(plex, attendu);
  }
  assert.deepEqual(docker.appels.map(({ url }) => url), scenarios.flatMap(() => [LISTE, STATS]));
});

test('les compteurs applicatifs sont lus par GET et seules les valeurs déclarées sont renvoyées', async (t) => {
  const fixtures = {
    '/plex/library/sections': { MediaContainer: { Directory: [
      { type: 'movie', key: '1' }, { type: 'show', key: '2' }, { type: 'artist', key: '3' },
      { type: 'movie', key: '../../autre' },
    ] } },
    '/plex/library/sections/1/all': { MediaContainer: { totalSize: 35 } },
    '/plex/library/sections/2/all': { MediaContainer: { totalSize: 12 } },
    '/plex/library/sections/3/albums': { MediaContainer: { totalSize: 71 } },
    '/kavita/api/Stats/server/stats': { seriesCount: 41, totalFiles: 693 },
    '/tautulli/api/v2?cmd=get_activity': { response: { result: 'success', data: {
      stream_count: '2', sessions: [
        { user: CLE, ip_address: '192.0.2.8', title: 'Film en lecture' },
        { user: 'invite', ip_address: '192.0.2.9', title: 'Épisode en lecture' },
        ...Array.from({ length: 9 }, (_, i) => ({ user: 'invité', title: 'Titre ' + i })),
      ],
    } } },
    '/gluetun/v1/vpn/status': { status: 'running' },
    '/gluetun/v1/publicip/ip': { region: 'Hollande-Septentrionale', country: 'Pays-Bas', public_ip: '192.0.2.2' },
    '/prowlarr/api/v1/indexerstats': { indexers: [{ numberOfGrabs: 12, numberOfQueries: 34,
      numberOfFailedGrabs: 1, numberOfFailedQueries: 2 }] },
    '/sonarr/api/v3/queue?page=1&pageSize=1': { totalRecords: 6 },
    '/sonarr/api/v3/wanted/missing?page=1&pageSize=1': { totalRecords: 9 },
    '/sonarr/api/v3/series': [{ id: 1 }, { id: 2 }, { id: 3 }],
    '/sonarr/api/v3/calendar': [],
    '/radarr/api/v3/queue/status': { totalCount: 3 },
    '/radarr/api/v3/movie': [
      { monitored: true, hasFile: false, isAvailable: true },
      { monitored: true, hasFile: false, isAvailable: false },
      { monitored: false, hasFile: false, isAvailable: true },
      { monitored: true, hasFile: true, isAvailable: true },
      { monitored: false, hasFile: true, isAvailable: true },
    ],
    '/seerr/api/v1/request/count': { pending: 2, approved: 8, completed: 7, available: 9 },
    '/posterizarr/api/assets/stats': { stats: { posters: 120, seasons: 46, folders: [{ path: '/data/prive' }] } },
  };
  const services = {
    plex: valeurs(['Albums', 71], ['Films', 35], ['Séries', 12]),
    kavita: valeurs(['Séries', 41], ['Fichiers', 693]),
    tautulli: [{ libelle: 'En lecture', valeur: 2 }, { libelle: 'Direct', valeur: 0 }, { libelle: 'Transcodage', valeur: 0 }, { libelle: 'Débit', valeur: 0, unite: 'o/s' }],
    gluetun: valeurs(['IP publique', '192.0.2.2'],
      ['Région', 'Hollande-Septentrionale'], ['Pays', 'Pays-Bas']),
    prowlarr: valeurs(['Captures', 12], ['Requêtes', 34], ['Captures échouées', 1], ['Demandes échouées', 2]),
    sonarr: valeurs(['Recherché', 9], ['Manquant', 9], ['En attente', 6], ['Séries', 3]),
    radarr: valeurs(['Recherché', 1], ['Manquant', 2], ['En attente', 3], ['Films', 2]),
    seerr: valeurs(['En attente', 2], ['Validées', 8], ['Complétées', 7]),
    posterizarr: valeurs(['Affiches', 120], ['Saisons', 46]),
  };
  const serveur = await fauxServeur(t, (req, res) => {
    const chemin = req.url.startsWith('/sonarr/api/v3/calendar?') ? '/sonarr/api/v3/calendar' : req.url;
    if (!Object.hasOwn(fixtures, chemin)) return res.writeHead(404).end();
    const secret = req.url.startsWith('/plex/') ? req.headers['x-plex-token'] : req.headers['x-api-key'];
    if (secret !== CLE) return res.writeHead(401).end();
    envoyerJson(res, fixtures[chemin]);
  });
  const env = { SECRETS_PRIVE_DIR: await dossier(t) };
  for (const nom of Object.keys(services)) {
    env[nom.toUpperCase() + '_URL'] = serveur.adresse + '/' + nom;
    await writeFile(join(env.SECRETS_PRIVE_DIR, nom + '-key'), CLE);
  }
  const sources = creerSourcesPrivees({ env, journal() {} });
  for (const [nom, attendu] of Object.entries(services)) {
    const reponse = await sources.lire('service', nom);
    const { sessions, ...sansDetail } = reponse;   // « sessions » : liste détaillée du grand widget Tautulli, vérifiée plus bas
    assert.deepEqual(sansDetail, { demo: false, nom, etat: 'ok', valeurs: attendu }, nom);
    if (nom === 'tautulli') {
      assert.ok(Array.isArray(sessions) && sessions.every((x) => ['titre', 'serie', 'progression', 'etat', 'mode', 'resolution', 'utilisateur'].every((c) => c in x)));
      assert.ok(sessions.length <= 50);
      assert.equal(reponse.valeurs.length, 4);
      assert.ok(!JSON.stringify(reponse).includes(CLE));
      assert.ok(!JSON.stringify(reponse).includes('192.0.2.8'));
    }
  }
  assert.equal((await sources.lire('conteneurs')).demo, true);
  assert.ok(serveur.appels.every(({ methode, url }) => methode === 'GET' && !url.includes(CLE)));
  // Les widgets riches (tâche 84) lisent quelques routes de plus par service : seul le minimum est exigé, toutes en GET.
  assert.ok(serveur.appels.length >= Object.keys(fixtures).length);
});

test('qBittorrent identifie le portail et conserve la session sans publier le cookie', async (t) => {
  const repertoire = await dossier(t);
  await writeFile(join(repertoire, 'qbittorrent-username'), 'lecteur-test');
  await writeFile(join(repertoire, 'qbittorrent-password'), CLE);
  let identifications = 0;
  let debitActif = 1500;
  const serveur = await fauxServeur(t, async (req, res) => {
    if (req.url === '/api/v2/auth/login') {
      let corps = '';
      for await (const partie of req) corps += partie;
      assert.equal(new URLSearchParams(corps).get('password'), CLE);
      const cookie = 'SID=test-cookie-' + ++identifications + '; HttpOnly';
      if (identifications === 1) res.writeHead(200, { 'Content-Type': 'text/plain', 'Set-Cookie': cookie }).end('Ok.');
      else res.writeHead(204, { 'Set-Cookie': cookie }).end();
      return;
    }
    // Le second relevé simule une session expirée, une seule réidentification suffit.
    if (req.headers.cookie !== 'SID=test-cookie-' + identifications || (identifications === 1 && req.url === '/api/v2/torrents/info' &&
        serveur.appels.filter(({ url }) => url === req.url).length > 1)) {
      res.writeHead(403).end();
      return;
    }
    if (req.url === '/api/v2/sync/maindata?rid=0') {
      envoyerJson(res, { server_state: { global_ratio: '-' } });
      return;
    }
    assert.equal(req.url, '/api/v2/torrents/info');
    envoyerJson(res, [
      { name: CLE, save_path: '/dossier/prive', progress: 0.5, state: 'downloading', dlspeed: debitActif, upspeed: 15 },
      { progress: 0, state: 'pausedDL', dlspeed: 0, upspeed: 0 },
      { progress: 0.8, state: 'queuedDL', dlspeed: 0, upspeed: 0 },
      { progress: 1, state: 'uploading', dlspeed: 0, upspeed: 100 },
      { progress: 1, state: 'pausedUP', dlspeed: 0, upspeed: 0 },
    ]);
  });
  t.mock.timers.enable({ apis: ['Date'], now: 0 });
  const sources = creerSourcesPrivees({ env: { QBITTORRENT_URL: serveur.adresse, SECRETS_PRIVE_DIR: repertoire } });
  const cache = sources.dernierEtat('service', 'qbittorrent');
  const attendu = { demo: false, nom: 'qbittorrent', etat: 'ok', telechargementsActifs: 1, valeurs: valeurs(
    ['En téléchargement', 3], ['Réception', 1500, 'o/s'], ['En partage', 2], ['Envoi', 115, 'o/s']) };
  const sansListe = ({ torrents, ...reste }) => reste;   // « torrents » : liste du grand widget, vérifiée ci-dessous
  const premiere = await sources.lire('service', 'qbittorrent');
  assert.deepEqual(sansListe(premiere), attendu);
  assert.ok(Array.isArray(premiere.torrents) && premiere.torrents.length <= 100);
  assert.ok(premiere.torrents.every((x) => x.progression < 100 && ['telechargement', 'pause', 'attente', 'erreur', 'verification', 'metadonnees'].includes(x.etat)));
  assert.ok(!JSON.stringify(premiere).includes('SID='));
  t.mock.timers.tick(30_000);
  // Le relevé précédent est servi immédiatement ; la session expirée est renouvelée en fond.
  assert.deepEqual(sansListe(await sources.lire('service', 'qbittorrent')), attendu);
  await cache.attendre();
  assert.equal(cache.echec(), false, 'renouvellement qBittorrent en échec');
  assert.deepEqual(sansListe(await sources.lire('service', 'qbittorrent')), attendu);
  assert.equal(identifications, 2);
  debitActif = 0;
  t.mock.timers.tick(30_000);
  assert.equal((await sources.lire('service', 'qbittorrent')).telechargementsActifs, 1);
  await cache.attendre();
  const sansTransfert = await sources.lire('service', 'qbittorrent');
  assert.equal(sansTransfert.telechargementsActifs, 0);
  assert.equal(sansTransfert.valeurs[0].valeur, 3);
  assert.equal(identifications, 2);
  assert.ok(serveur.appels.every(({ url, methode }) => methode === 'GET' || url === '/api/v2/auth/login'));
});

test('qBittorrent renvoie le cookie WebUI personnalisé uniquement au service configuré', async () => {
  const origine = 'https://service.example.test';
  const cookie = 'session.WebUI-test=valeur-fictive-session';
  const appels = [];
  let redirection = false;
  const relever = creerQbittorrent(origine, { QBITTORRENT_USERNAME: 'lecteur-fictif', QBITTORRENT_PASSWORD: CLE },
    async (url, { method, headers, redirect }) => {
      appels.push([url, method, headers.cookie, redirect]);
      if (url.endsWith('/api/v2/auth/login')) {
        return new Response('Ok.', { headers: [
          ['Set-Cookie', 'trop-long=' + 'x'.repeat(257)],
          ['Set-Cookie', cookie + '; HttpOnly; Secure; Path=/'],
        ] });
      }
      if (redirection) return Response.redirect('https://ailleurs.example.test/');
      return Response.json([{ name: 'valeur-fictive-session', progress: 0.5, dlspeed: 0, upspeed: 0 }]);
    });
  const releve = await relever();
  assert.equal(releve.telechargements, 1);
  assert.equal(releve.liste[0].nom, 'Sans nom');
  redirection = true;
  await assert.rejects(relever(), /Réponse refusée/);
  assert.deepEqual(appels, [
    [origine + '/api/v2/auth/login', 'POST', undefined, 'error'],
    [origine + '/api/v2/torrents/info', 'GET', cookie, 'error'],
    [origine + '/api/v2/sync/maindata?rid=0', 'GET', cookie, 'error'],
    [origine + '/api/v2/torrents/info', 'GET', cookie, 'error'],
  ]);
});

test('qBittorrent garde le cookie de session usuel en présence d’un cookie de proxy', async () => {
  const origine = 'https://service.example.test';
  const relever = creerQbittorrent(origine, { QBITTORRENT_USERNAME: 'lecteur-fictif', QBITTORRENT_PASSWORD: CLE },
    async (url, { headers }) => {
      if (url === origine + '/api/v2/auth/login') {
        return new Response(null, { status: 204, headers: [
          ['Set-Cookie', 'contexte=fictif'],
          ['Set-Cookie', 'QBT_SID_8080=session-fictive; HttpOnly'],
        ] });
      }
      assert.equal(headers.cookie, 'QBT_SID_8080=session-fictive');
      return Response.json([]);
    });
  assert.equal((await relever()).telechargements, 0);
});

test('qBittorrent choisit le cookie WebUI configuré parmi deux cookies valides', async () => {
  const origine = 'https://service.example.test';
  const nomCookie = 'session.WebUI-test';
  const cookie = nomCookie + '=session-fictive';
  const env = { QBITTORRENT_USERNAME: 'lecteur-fictif', QBITTORRENT_PASSWORD: CLE, QBITTORRENT_COOKIE_NAME: nomCookie };
  const appels = [];
  const relever = creerQbittorrent(origine, env, async (url, { method, headers }) => {
    appels.push([url, method, headers.cookie]);
    if (url === origine + '/api/v2/auth/login') {
      return new Response('Ok.', { headers: [
        ['Set-Cookie', nomCookie + '-proxy=contexte-fictif; Path=/'],
        ['Set-Cookie', cookie + '; HttpOnly; Secure; Path=/'],
      ] });
    }
    return Response.json([]);
  });
  assert.equal((await relever()).telechargements, 0);
  assert.deepEqual(appels, [
    [origine + '/api/v2/auth/login', 'POST', undefined],
    [origine + '/api/v2/torrents/info', 'GET', cookie],
    [origine + '/api/v2/sync/maindata?rid=0', 'GET', cookie],
  ]);
});

test('redirections, types incorrects et réponses trop grandes donnent une erreur générique et gardée trente secondes', async (t) => {
  const cible = await fauxServeur(t, (_req, res) => envoyerJson(res, {}));
  let mode = 'redirect';
  const serveur = await fauxServeur(t, (_req, res) => {
    if (mode === 'redirect') return res.writeHead(302, { Location: cible.adresse + '/' + CLE }).end();
    if (mode === 'html') return res.writeHead(200, { 'Content-Type': 'text/html' }).end(CLE);
    if (mode === 'volume') return res.writeHead(200, { 'Content-Type': 'application/json' }).end('z'.repeat(1024 * 1024 + 1));
    envoyerJson(res, { pending: 0, approved: 0, available: 0 });
  });
  const repertoire = await dossier(t);
  await writeFile(join(repertoire, 'seerr-key'), CLE);
  t.mock.timers.enable({ apis: ['Date'], now: 0 });
  const messages = [];
  const sources = creerSourcesPrivees({ env: { SEERR_URL: serveur.adresse, SECRETS_PRIVE_DIR: repertoire },
    journal: (message) => messages.push(message) });
  // Échecs ralentis (§ 5.5) : l’erreur est gardée trente secondes, puis deux fois plus après chaque nouvel échec.
  for (const [i, etape] of ['redirect', 'html', 'volume'].entries()) {
    mode = etape;
    const erreur = { statut: 503, message: 'Source privée indisponible' };
    await assert.rejects(sources.lire('service', 'seerr'), erreur);
    await assert.rejects(sources.lire('service', 'seerr'), erreur);
    t.mock.timers.tick(30_000 * 2 ** i - 1);
    await assert.rejects(sources.lire('service', 'seerr'), erreur);
    assert.equal(serveur.appels.length, i + 1);
    t.mock.timers.tick(1);
  }
  assert.equal(cible.appels.length, 0);
  assert.equal(serveur.appels.length, 3);
  assert.equal(messages.length, 1);
  assert.ok(messages.every((message) => !message.includes(CLE) && !message.includes(serveur.adresse)));
  mode = 'ok';
  assert.equal((await sources.lire('service', 'seerr')).etat, 'ok');
});

test('une fonction HTTP injectée reçoit seulement des URL et méthodes fixes, avec une échéance', async (t) => {
  const repertoire = await dossier(t);
  await writeFile(join(repertoire, 'gluetun-key'), CLE);
  const env = { GLUETUN_URL: 'http://service.invalid/prefixe', SECRETS_PRIVE_DIR: repertoire };
  const appels = [];
  const sources = creerSourcesPrivees({ env, appelerHttp: async (url, options) => {
    appels.push({ url: String(url), options });
    return Response.json({ status: 'stopped', region: '192.0.2.2' });
  } });
  assert.deepEqual(await sources.lire('service', 'gluetun'), { demo: false, nom: 'gluetun', etat: 'ok',
    valeurs: valeurs(['IP publique', '—'], ['Région', '—'], ['Pays', '—']) });
  assert.equal(appels.length, 1);
  assert.equal(appels[0].url, 'http://service.invalid/prefixe/v1/vpn/status');
  assert.equal(appels[0].options.method, 'GET');
  assert.equal(appels[0].options.redirect, 'error');
  assert.ok(appels[0].options.signal instanceof AbortSignal);
});

test('Tautulli vide et Gluetun invalide ne publient ni identifiant ni IP mal formée', async (t) => {
  const repertoire = await dossier(t);
  await writeFile(join(repertoire, 'tautulli-key'), CLE);
  await writeFile(join(repertoire, 'gluetun-key'), CLE);
  const sources = creerSourcesPrivees({ env: {
    TAUTULLI_URL: 'http://service.invalid/tautulli', GLUETUN_URL: 'http://service.invalid/gluetun',
    SECRETS_PRIVE_DIR: repertoire,
  }, appelerHttp: async (url) => {
    if (String(url).endsWith('/api/v2?cmd=get_activity')) {
      return Response.json({ response: { result: 'success', data: { stream_count: 0, sessions: [] } } });
    }
    if (String(url).endsWith('/v1/vpn/status')) return Response.json({ status: 'running' });
    return Response.json({ public_ip: CLE, region: CLE, country: 'France' });
  } });
  const tautulli = await sources.lire('service', 'tautulli');
  const gluetun = await sources.lire('service', 'gluetun');
  assert.deepEqual(tautulli.valeurs.map((v) => v.libelle), ['En lecture', 'Direct', 'Transcodage', 'Débit']);
  assert.deepEqual(gluetun.valeurs, valeurs(['IP publique', '—'], ['Région', '—'], ['Pays', 'France']));
  assert.ok(!JSON.stringify({ tautulli, gluetun }).includes(CLE));
});

test('une liste Docker invalide n’autorise ni statistique ni réponse de démonstration', async (t) => {
  const socket = join(await dossier(t), 'docker.sock');
  const docker = await fauxServeur(t, (_req, res) => {
    res.writeHead(302, { Location: '/containers/plex/json' }).end();
  }, socket);
  const sources = creerSourcesPrivees({ env: { DOCKER_SOCKET: socket }, journal() {} });
  await assert.rejects(sources.lire('conteneurs'), { statut: 503, message: 'Source privée indisponible' });
  assert.deepEqual(docker.appels.map(({ url }) => url), [LISTE]);
});

test('les compteurs configurés ne sont collectés que par une route privée avec session', async (t) => {
  const service = await fauxServeur(t, (_req, res) => envoyerJson(res, { pending: 5, approved: 7, available: 3 }));
  const repertoire = await mkdtemp(join(tmpdir(), 'nexus-p5-'));
  const serveurs = [];
  let connexionReussie = false;
  t.after(async () => {
    try {
      // La fermeture de l’administration écrit les connexions encore en mémoire.
      await Promise.all(serveurs.map(serveur => new Promise(resolve => {
        serveur.close(resolve);
        serveur.closeAllConnections();
      })));
      if (connexionReussie) {
        assert.ok((await stat(join(repertoire, 'journal-connexions.sqlite'))).isFile());
      }
    } finally {
      await rm(repertoire, { force: true, recursive: true });
    }
  });
  await writeFile(join(repertoire, 'seerr-key'), CLE);
  let code;
  const app = creerApplication({ dossierDonnees: repertoire,
    env: { ROLE: 'tout', EXIGER_2FA: '0', SEERR_URL: service.adresse, SECRETS_PRIVE_DIR: repertoire },
    journal: (message) => { code ??= /: ([A-Z0-9]{4}-[A-Z0-9]{4})/.exec(message)?.[1]; },
  });
  async function ouvrir(serveur) {
    serveur.listen(0, '127.0.0.1');
    await once(serveur, 'listening');
    serveurs.push(serveur);
    return 'http://127.0.0.1:' + serveur.address().port;
  }
  const publicUrl = await ouvrir(app.publique);
  const adminUrl = await ouvrir(app.admin);
  const route = '/admin/api/prive/service/seerr';
  assert.equal((await fetch(publicUrl + route)).status, 404);
  assert.equal((await fetch(adminUrl + route)).status, 401);
  assert.equal(service.appels.length, 0);

  const motDePasse = 'Mot de passe de test avec assez de caractères';
  const poster = (chemin, corps) => fetch(adminUrl + chemin, {
    method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(corps),
  });
  assert.equal((await poster('/admin/api/installer', { code, utilisateur: 'proprietaire', motDePasse, confirmationMotDePasse: motDePasse })).status, 200);
  const connexion = await poster('/admin/api/connexion', { utilisateur: 'proprietaire', motDePasse });
  assert.equal(connexion.status, 200);
  connexionReussie = true;
  const reponse = await fetch(adminUrl + route, {
    headers: { cookie: connexion.headers.get('set-cookie').split(';')[0] },
  });
  assert.equal(reponse.status, 200);
  assert.equal(reponse.headers.get('cache-control'), 'no-store');
  assert.deepEqual(await reponse.json(), { demo: false, nom: 'seerr', etat: 'ok',
    valeurs: valeurs(['En attente', 5], ['Validées', 7], ['Complétées', 3]) });
  assert.equal(service.appels.length, 1);
});

test('Plex refuse de prendre la taille d’une page pour le total d’une bibliothèque', async (t) => {
  const repertoire = await dossier(t);
  await writeFile(join(repertoire, 'plex-key'), CLE);
  const sources = creerSourcesPrivees({ env: { PLEX_URL: 'http://service.invalid', SECRETS_PRIVE_DIR: repertoire },
    journal() {}, appelerHttp: async (url) => Response.json({
      MediaContainer: url.endsWith('/library/sections')
        ? { Directory: [{ type: 'movie', key: '1' }] }
        : { size: 1, offset: 0 },
    }),
  });
  await assert.rejects(sources.lire('service', 'plex'), { statut: 503 });
});
