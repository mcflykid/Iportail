// Proxy de socket amont (IPORTAIL_DOCKER_AMONT, issue 764) : le lecteur interne relaie vers un socket-proxy
// joint par le réseau, en gardant sa propre liste de lectures. Faux amont TCP sur la boucle locale ; le nom et
// l’adresse privée sont fictifs : la connexion de test est redirigée après le contrôle de l’adresse.
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { existsSync } from 'node:fs';
import { mkdtemp, rm } from 'node:fs/promises';
import { createServer, request } from 'node:http';
import { connect, createServer as creerServeurTcp } from 'node:net';
import { join } from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import { EVENEMENT_SONDE, creerProxyDocker, lireAmontDocker, sonderAmontDocker } from '../server/docker-proxy.js';
import { creerJournalDemarrage } from '../server/journal-technique.js';
import { creerSourcesPrivees } from '../server/prive/sources/index.js';

const racine = fileURLToPath(new URL('..', import.meta.url));
const LISTE = '/containers/json?all=true';
const ADRESSE_FICTIVE = '10.0.0.7';
const fermer = (serveur) => new Promise((resolve) => { serveur.close(resolve); serveur.closeAllConnections?.(); });

// Faux socket-proxy permissif : il accepte tout, écritures comprises, sauf si on lui demande de refuser POST.
async function fauxAmont(t, repondre) {
  const appels = [];
  const serveur = createServer(async (req, res) => {
    let corps = '';
    for await (const partie of req) corps += partie;
    appels.push({ methode: req.method, chemin: req.url, hote: req.headers.host, corps });
    repondre(req, res);
  }).listen(0, '127.0.0.1');
  await once(serveur, 'listening');
  t.after(() => fermer(serveur));
  return { appels, port: serveur.address().port };
}
const inventaire = (req, res) => res.writeHead(200, { 'Content-Type': 'application/json' })
  .end(JSON.stringify([{ Id: 'a1', Names: ['/agenda-fictif'], State: 'running', Status: 'Up', Env: ['SECRET=fictif'] }]));

// Amont tel que lu dans IPORTAIL_DOCKER_AMONT, avec une résolution et une connexion de test.
function amontFictif(port, { adresses = [{ address: ADRESSE_FICTIVE, family: 4 }], valeur = 'tcp://socket-proxy-fictif:2375' } = {}) {
  const connexions = [];
  return {
    connexions,
    amont: { ...lireAmontDocker(valeur), resoudre: async () => adresses,
      connecter: (adresse, portAmont) => { connexions.push([adresse, portAmont]); return connect({ host: '127.0.0.1', port }); } },
  };
}

async function lecteur(t, amont) {
  const dossier = await mkdtemp('/tmp/iportail-amont-');
  const socket = join(dossier, 'proxy.sock');
  const serveur = creerProxyDocker({ amont }).listen(socket);
  await once(serveur, 'listening');
  t.after(async () => { await fermer(serveur); await rm(dossier, { recursive: true, force: true }); });
  return socket;
}

function demander(socketPath, path, method = 'GET') {
  return new Promise((resolve, reject) => {
    const req = request({ socketPath, path, method, agent: false }, async (res) => {
      let texte = '';
      for await (const partie of res) texte += partie;
      resolve({ statut: res.statusCode, texte, entetes: res.headers });
    });
    req.once('error', reject);
    req.end();
  });
}

test('IPORTAIL_DOCKER_AMONT n’accepte que tcp: vers un nom de service ou une adresse IP, sans autre élément', () => {
  for (const [valeur, hote, port] of [['tcp://socket-proxy:2375', 'socket-proxy', 2375], ['tcp://socket_proxy', 'socket_proxy', 2375],
    ['TCP://Socket-Proxy:2376', 'Socket-Proxy', 2376], ['tcp://10.0.0.7:2375/', '10.0.0.7', 2375], ['tcp://[fd00::7]:2375', 'fd00::7', 2375]]) {
    const amont = lireAmontDocker(valeur);
    assert.deepEqual([amont?.hote, amont?.port], [hote, port], valeur);
  }
  for (const valeur of ['', 'socket-proxy:2375', 'http://socket-proxy:2375', 'https://socket-proxy:2375', 'unix:///var/run/docker.sock',
    'tcp:///var/run/docker.sock', 'tcp://proxy.exemple.test:2375', 'tcp://utilisateur:fictif@socket-proxy:2375',
    'tcp://socket-proxy:2375/v1.47', 'tcp://socket-proxy:2375?x=1', 'tcp://socket-proxy:2375#a', 'tcp://socket-proxy:0',
    'tcp://socket-proxy:70000', 'tcp://-proxy:2375', 'tcp://socket proxy:2375', undefined]) {
    assert.equal(lireAmontDocker(valeur), null, String(valeur));
  }
});

test('le lecteur relaie ses lectures vers le faux amont, à l’adresse vérifiée, et projette la réponse', async (t) => {
  const { appels, port } = await fauxAmont(t, inventaire);
  const { amont, connexions } = amontFictif(port);
  const socket = await lecteur(t, amont);
  const reponse = await demander(socket, LISTE);
  assert.equal(reponse.statut, 200);
  assert.equal(reponse.entetes['x-iportail-docker-proxy'], '1');
  assert.deepEqual(JSON.parse(reponse.texte), [{ Id: 'a1', State: 'running', Status: 'Up', Names: ['/agenda-fictif'], Config: {} }]);
  assert.doesNotMatch(reponse.texte, /SECRET/);
  // Connexion à l’adresse contrôlée, sans nouvelle résolution du nom ; le nom ne sert qu’à l’en-tête Host.
  assert.deepEqual(connexions, [[ADRESSE_FICTIVE, 2375]]);
  assert.deepEqual(appels, [{ methode: 'GET', chemin: LISTE, hote: 'socket-proxy-fictif:2375', corps: '' }]);
});

test('écritures et routes hors liste sont refusées par le lecteur, même si l’amont les accepterait', async (t) => {
  const { appels, port } = await fauxAmont(t, (req, res) => res.writeHead(200, { 'Content-Type': 'application/json' }).end('{}'));
  const { amont, connexions } = amontFictif(port);
  const socket = await lecteur(t, amont);
  for (const [chemin, methode] of [['/containers/agenda-fictif/stop', 'POST'], ['/containers/agenda-fictif', 'DELETE'],
    [LISTE, 'POST'], [LISTE, 'PUT'], ['/containers/create', 'POST'], ['/images/create?fromImage=fictive', 'POST'],
    ['/version', 'GET'], ['/containers/json', 'GET'], ['/containers/agenda-fictif/logs', 'GET'], ['/v1.47' + LISTE, 'GET'],
    ['/exec/a1/start', 'POST'], ['/containers/agenda-fictif/archive?path=/', 'GET']]) {
    assert.equal((await demander(socket, chemin, methode)).statut, 403, `${methode} ${chemin}`);
  }
  assert.deepEqual(appels, []);
  assert.deepEqual(connexions, []);
});

test('un amont hors réseau privé est refusé avant toute connexion', async (t) => {
  const { appels, port } = await fauxAmont(t, inventaire);
  const cas = [
    ['boucle locale', { adresses: [{ address: '127.0.0.1', family: 4 }] }],
    ['boucle locale IPv6', { adresses: [{ address: '::1', family: 6 }] }],
    ['métadonnées du nuage', { adresses: [{ address: '169.254.169.254', family: 4 }] }],
    ['adresse publique', { adresses: [{ address: '8.8.8.8', family: 4 }] }],
    ['réponse mêlée', { adresses: [{ address: ADRESSE_FICTIVE, family: 4 }, { address: '8.8.8.8', family: 4 }] }],
    ['résolution vide', { adresses: [] }],
    ['adresse publique littérale', { valeur: 'tcp://8.8.8.8:2375' }],
    ['boucle locale littérale', { valeur: 'tcp://127.0.0.1:2375' }],
    ['localhost', { valeur: 'tcp://localhost:2375' }],
  ];
  for (const [nom, options] of cas) {
    const { amont, connexions } = amontFictif(port, options);
    const socket = await lecteur(t, amont);
    assert.equal((await demander(socket, LISTE)).statut, 503, nom);
    assert.equal(await sonderAmontDocker(amont), 'interdit', nom);
    assert.deepEqual(connexions, [], nom);
  }
  assert.deepEqual(appels, []);
});

test('aucune redirection n’est suivie, et la taille et le délai de l’amont sont bornés', async (t) => {
  let mode = 'redirection';
  const { appels, port } = await fauxAmont(t, (req, res) => {
    if (mode === 'redirection') res.writeHead(302, { Location: 'http://10.0.0.8:2375' + LISTE, 'Content-Type': 'application/json' }).end('[]');
    else if (mode === 'volumineux') res.writeHead(200, { 'Content-Type': 'application/json' }).end(JSON.stringify(['x'.repeat(1024 * 1024)]));
    // Mode « muet » : l’amont ne répond jamais.
  });
  const { amont, connexions } = amontFictif(port);
  const socket = await lecteur(t, amont);
  assert.equal((await demander(socket, LISTE)).statut, 503);
  mode = 'volumineux';
  assert.equal((await demander(socket, LISTE)).statut, 503);
  mode = 'muet';
  const debut = performance.now();
  assert.equal((await demander(socket, LISTE)).statut, 503);
  assert.ok(performance.now() - debut < 4500, 'délai borné');
  assert.deepEqual(appels.map((a) => a.chemin), [LISTE, LISTE, LISTE]);
  assert.deepEqual(connexions.map(([adresse]) => adresse), [ADRESSE_FICTIVE, ADRESSE_FICTIVE, ADRESSE_FICTIVE]);
});

test('la sonde distingue un amont en lecture seule, un amont permissif et un amont injoignable', async (t) => {
  for (const [statut, attendu] of [[403, 'refuse'], [405, 'refuse'], [200, 'permissif'], [404, 'permissif'], [302, 'permissif']]) {
    const { appels, port } = await fauxAmont(t, (req, res) => res.writeHead(statut).end());
    assert.equal(await sonderAmontDocker(amontFictif(port).amont), attendu, String(statut));
    // Une seule requête, sans corps, sur une route que Docker ne définit qu’en GET.
    assert.deepEqual(appels.map(({ methode, chemin, corps }) => [methode, chemin, corps]), [['POST', LISTE, '']]);
  }
  const libre = creerServeurTcp().listen(0, '127.0.0.1');
  await once(libre, 'listening');
  const portFerme = libre.address().port;
  await fermer(libre);
  assert.equal(await sonderAmontDocker(amontFictif(portFerme).amont), 'injoignable');
  // Amont qui accepte la connexion mais ne répond jamais : délai borné, puis connexion refermée par le lecteur
  // (sinon la fermeture du faux amont attendrait indéfiniment).
  const muet = creerServeurTcp((connexion) => connexion.resume()).listen(0, '127.0.0.1');
  await once(muet, 'listening');
  assert.equal(await sonderAmontDocker(amontFictif(muet.address().port).amont, 200), 'injoignable');
  await fermer(muet);
});

test('chaque résultat de sonde a un message catalogué, sans l’adresse de l’amont', () => {
  const lignes = [];
  const journal = creerJournalDemarrage({ IPORTAIL_LOG_FORMAT: 'json', ROLE: 'prive' }, (ligne) => lignes.push(ligne));
  for (const id of Object.values(EVENEMENT_SONDE)) journal.evenement(id);
  const evenements = lignes.map((ligne) => JSON.parse(ligne));
  assert.deepEqual(evenements.map((e) => [e.id, e.niveau]), [['docker_amont_actif', 'INFO'],
    ['docker_amont_permissif', 'AVERTISSEMENT'], ['docker_amont_refuse', 'AVERTISSEMENT'], ['docker_amont_injoignable', 'AVERTISSEMENT']]);
  assert.doesNotMatch(lignes.join('\n'), /socket-proxy|2375|tcp:/);
});

test('amont injoignable : Docker indisponible pour le portail, sans plantage du lecteur', async (t) => {
  const libre = creerServeurTcp().listen(0, '127.0.0.1');
  await once(libre, 'listening');
  const portFerme = libre.address().port;
  await fermer(libre);
  const socket = await lecteur(t, amontFictif(portFerme).amont);
  // Le portail lit Docker par la socket du lecteur, comme dans le conteneur unique.
  const sources = creerSourcesPrivees({ env: { DOCKER_SOCKET: socket } });
  await assert.rejects(sources.lire('conteneurs'));
  await assert.rejects(sources.lireInventaireSupervision());
  // Le lecteur répond toujours, par un refus explicite.
  assert.equal((await demander(socket, LISTE)).statut, 503);
  assert.equal((await demander(socket, LISTE, 'POST')).statut, 403);
});

test('le lecteur lancé seul journalise la sonde sans l’adresse et reste en service', async (t) => {
  const dossier = await mkdtemp('/tmp/iportail-amont-');
  t.after(() => rm(dossier, { recursive: true, force: true }));
  const lancer = (DOCKER_AMONT) => {
    const socket = join(dossier, 'proxy-' + Math.random().toString(36).slice(2) + '.sock');
    const enfant = spawn(process.execPath, [join(racine, 'server/docker-proxy.js')], { cwd: racine, stdio: ['ignore', 'pipe', 'pipe'],
      env: { PATH: process.env.PATH, IPORTAIL_LOG_FORMAT: 'json', NO_COLOR: '1', DOCKER_PROXY_SOCKET: socket, DOCKER_AMONT } });
    let sortie = '';
    enfant.stdout.on('data', (d) => { sortie += d; });
    enfant.stderr.on('data', (d) => { sortie += d; });
    t.after(() => { if (enfant.exitCode === null) enfant.kill('SIGKILL'); });
    return { enfant, socket, sortie: () => sortie };
  };
  const attendre = async (condition) => {
    const fin = Date.now() + 10_000;
    while (!condition()) {
      if (Date.now() > fin) throw new Error('délai dépassé');
      await new Promise((resolve) => setTimeout(resolve, 50));
    }
  };
  // Boucle locale : refusée par le contrôle des adresses. Le lecteur l’annonce et refuse les lectures.
  const refuse = lancer('tcp://127.0.0.1:2375');
  await attendre(() => /docker_amont_refuse/.test(refuse.sortie()));
  assert.ok(existsSync(refuse.socket));
  assert.equal((await demander(refuse.socket, LISTE)).statut, 503);
  assert.equal(refuse.enfant.exitCode, null);
  assert.doesNotMatch(refuse.sortie(), /127\.0\.0\.1|2375|tcp:/);
  // Adresse invalide : le lecteur ne démarre pas.
  const invalide = lancer('http://socket-proxy:2375');
  const [code] = await once(invalide.enfant, 'exit');
  assert.equal(code, 1);
  assert.match(invalide.sortie(), /docker_proxy_indisponible/);
  assert.ok(!existsSync(invalide.socket));
});
