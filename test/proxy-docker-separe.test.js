// Installation existante avec un proxy Docker séparé (compose antérieur au conteneur unique) :
// - conteneur proxy : `command: node server/docker-proxy.js`, `user: 1000:1000`, groupe de la socket ajouté,
//   socket du moteur montée dans /docker-moteur, socket filtrée partagée par un volume /docker-lecture ;
// - conteneur portail : `user: 1000:1000`, `DOCKER_SOCKET=/docker-lecture/proxy.sock`.
// La nouvelle image doit la faire fonctionner sans aucun changement. Valeurs fictives uniquement.
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { existsSync, readFileSync } from 'node:fs';
import { mkdtemp, rm } from 'node:fs/promises';
import { get, createServer } from 'node:http';
import { createServer as creerServeurTcp } from 'node:net';
import { join } from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { SOCKET_MOTEUR_SEPARE, SOCKET_PROXY_SEPARE } from '../server/docker-proxy.js';
import { SOCKET_MOTEUR } from '../server/identite.js';
import { creerSourcesPrivees } from '../server/prive/sources/index.js';
import { EVENEMENT_PLAN, planifierDocker } from '../server/superviseur.js';

const racine = fileURLToPath(new URL('..', import.meta.url));
const montageMoteurSepare = `40 25 0:6 /docker.sock ${SOCKET_MOTEUR_SEPARE} ro - tmpfs tmpfs rw\n`;

test('les chemins du proxy séparé restent ceux des anciennes installations', () => {
  assert.equal(SOCKET_MOTEUR_SEPARE, '/docker-moteur/docker.sock');
  assert.equal(SOCKET_PROXY_SEPARE, '/docker-lecture/proxy.sock');
  assert.notEqual(SOCKET_MOTEUR, SOCKET_MOTEUR_SEPARE);
});

test('l’image ne restreint pas /docker-moteur, que le proxy séparé en 1000:1000 doit traverser', () => {
  const dockerfile = readFileSync(join(racine, 'Dockerfile'), 'utf8');
  assert.doesNotMatch(dockerfile, /\/docker-moteur\b/);
  assert.match(dockerfile, /install -d -o 0 -g 1001 -m 0750 \/iportail-moteur\b/);
});

test('un portail relié à un proxy externe ne journalise aucun avertissement de lecture de Docker', () => {
  const env = { DOCKER_SOCKET: SOCKET_PROXY_SEPARE };
  for (const uid of [1000, 0]) {
    const plan = planifierDocker({ env, uid, lire: () => assert.fail('aucune socket du moteur à lire'),
      lireMontages: () => montageMoteurSepare });
    assert.deepEqual(plan, { motif: 'externe', proxy: null });
    assert.equal(EVENEMENT_PLAN[plan.motif], undefined);
  }
});

const portLibre = async () => {
  const serveur = creerServeurTcp().listen(0, '127.0.0.1');
  await once(serveur, 'listening');
  const { port } = serveur.address();
  await new Promise((resolve) => serveur.close(resolve));
  return port;
};
const attendre = async (condition, limite = 20_000) => {
  const fin = Date.now() + limite;
  while (!(await condition())) {
    if (Date.now() > fin) throw new Error('délai dépassé');
    await new Promise((resolve) => setTimeout(resolve, 100));
  }
};
const sante = (port) => new Promise((resolve) => {
  get({ hostname: '127.0.0.1', port, path: '/health' }, (r) => { r.resume(); resolve(r.statusCode === 200); })
    .on('error', () => resolve(false));
});
const lancer = (t, script, env) => {
  const enfant = spawn(process.execPath, [join(racine, script)], { cwd: racine, env, stdio: ['ignore', 'pipe', 'pipe'] });
  let sortie = '';
  enfant.stdout.on('data', (d) => { sortie += d; });
  enfant.stderr.on('data', (d) => { sortie += d; });
  t.after(() => { if (enfant.exitCode === null) enfant.kill('SIGKILL'); });
  return { enfant, sortie: () => sortie };
};

test('proxy séparé et portail en 1000:1000 : les deux points d’entrée de l’image lisent Docker sans changement',
  { skip: process.getuid?.() === 0 && 'le portail de compatibilité tourne sans root' }, async (t) => {
    const dossier = await mkdtemp('/tmp/iportail-separe-');
    t.after(() => rm(dossier, { recursive: true, force: true }));
    const socketMoteur = join(dossier, 'moteur.sock'), socketProxy = join(dossier, 'proxy.sock');
    const appels = [];
    const moteur = createServer((req, res) => {
      appels.push(req.url);
      if (!req.url.startsWith('/containers/json')) return res.writeHead(404).end();
      res.writeHead(200, { 'Content-Type': 'application/json' })
        .end(JSON.stringify([{ Names: ['/agenda-fictif'], State: 'exited', Status: 'Exited (0)' }]));
    }).listen(socketMoteur);
    await once(moteur, 'listening');
    t.after(() => new Promise((resolve) => { moteur.close(resolve); moteur.closeAllConnections(); }));

    // Conteneur proxy : même commande que l’ancien compose. Seuls les chemins de montage sont simulés ici.
    const base = { PATH: process.env.PATH, IPORTAIL_LOG_FORMAT: 'json', NO_COLOR: '1' };
    const proxy = lancer(t, 'server/docker-proxy.js', { ...base, DOCKER_MOTEUR_SOCKET: socketMoteur, DOCKER_PROXY_SOCKET: socketProxy });
    await attendre(() => existsSync(socketProxy));

    // Le portail lit les conteneurs par la socket partagée désignée par DOCKER_SOCKET.
    const sources = creerSourcesPrivees({ env: { DOCKER_SOCKET: socketProxy } });
    const conteneurs = await sources.lire('conteneurs');
    assert.equal(conteneurs.demo, false);
    assert.deepEqual(conteneurs.elements.map((c) => [c.nom, c.etat]), [['agenda-fictif', 'exited']]);
    assert.ok(appels.some((url) => url.startsWith('/containers/json')));

    // Conteneur portail : point d’entrée par défaut de la nouvelle image (superviseur), lancé sans root.
    const port = await portLibre();
    const portail = lancer(t, 'server/superviseur.js', { ...base, HOME: dossier, DATA_DIR: join(dossier, 'donnees'),
      PORT_ADMIN: String(port), DOCKER_SOCKET: socketProxy });
    await attendre(() => sante(port));
    portail.enfant.kill('SIGTERM');
    await once(portail.enfant, 'exit');
    assert.doesNotMatch(portail.sortie(), /docker_lecture_sans_root|docker_socket_|docker_proxy_indisponible|identite_refusee/);
    assert.doesNotMatch(proxy.sortie(), /docker_proxy_indisponible/);
    assert.equal(proxy.enfant.exitCode, null, 'le proxy séparé reste en service');
  });
