import assert from 'node:assert/strict';
import { once } from 'node:events';
import { mkdtemp, rm } from 'node:fs/promises';
import { createServer, request } from 'node:http';
import { join } from 'node:path';
import test from 'node:test';
import { creerProxyDocker } from '../server/docker-proxy.js';
import { creerSourcesPrivees } from '../server/prive/sources/index.js';

const liste = '/containers/json?all=true';

async function fauxProxy(t, statutInitial, options = {}, inventaire = []) {
  const dossier = await mkdtemp('/tmp/iportail-proxy-fixture-');
  const socket = join(dossier, 'partage.sock');
  let statut = statutInitial;
  const appels = [], messages = [];
  const serveur = createServer(async (req, res) => {
    let corps = '';
    for await (const partie of req) corps += partie;
    appels.push([req.method, req.url, corps]);
    res.writeHead(req.method === 'POST' ? statut : 200, { 'Content-Type': 'application/json' })
      .end(req.method === 'POST' ? '{}' : JSON.stringify(inventaire));
  }).listen(socket);
  t.after(async () => {
    await new Promise(resolve => { serveur.close(resolve); serveur.closeAllConnections(); });
    await rm(dossier, { recursive: true, force: true });
  });
  await once(serveur, 'listening');
  const sources = creerSourcesPrivees({ env: { DOCKER_SOCKET: socket, DOCKER_PROXY_PARTAGE: '1', ...options },
    journal: message => messages.push(message) });
  return { sources, appels, messages, changerStatut: valeur => { statut = valeur; } };
}

for (const statut of [403, 405]) {
  test(`un proxy partagé qui refuse la sonde sans effet (${statut}) fournit les mesures`, async t => {
    const { sources, appels } = await fauxProxy(t, statut);
    assert.deepEqual(await sources.lire('conteneurs'), { demo: false, elements: [] });
    assert.deepEqual(appels, [['POST', liste, ''], ['GET', liste, '']]);
  });
}

for (const [profil, statut] of [['proxy permissif', 200], ['moteur brut simulé', 404], ['redirection', 302]]) {
  test(`Docker écarte le ${profil} avant toute lecture`, async t => {
    const { sources, appels, messages } = await fauxProxy(t, statut);
    await assert.rejects(sources.lire('conteneurs'), { statut: 503 });
    await assert.rejects(sources.lireInventaireSupervision(), { statut: 503 });
    assert.deepEqual(appels, [['POST', liste, '']]);
    assert.match(messages.join('\n'), /proxy Docker partagé.*403 ou 405/i);
  });
}

test('Docker sonde au démarrage puis écarte les lectures après un changement de filtrage', async t => {
  const { sources, appels, changerStatut } = await fauxProxy(t, 403);
  t.mock.timers.enable({ apis: ['setInterval'] });
  t.after(() => sources.arreterDocker?.());
  await sources.demarrerDocker?.();
  assert.deepEqual(appels, [['POST', liste, '']]);
  await sources.lire('conteneurs');
  changerStatut(200);
  t.mock.timers.tick(60_000);
  await Promise.all(Array.from({ length: 12 }, () => assert.rejects(sources.lire('conteneurs'), { statut: 503 })));
  assert.deepEqual(appels, [['POST', liste, ''], ['GET', liste, ''], ['POST', liste, '']]);
});

test('sans l’option proxy partagé, le marqueur du proxy dédié reste obligatoire', async t => {
  const { sources, appels } = await fauxProxy(t, 403, { DOCKER_PROXY_PARTAGE: '' });
  await assert.rejects(sources.lire('conteneurs'), { statut: 503 });
  assert.deepEqual(appels, [['GET', liste, '']]);
});

function demander(socketPath, path, method = 'GET') {
  return new Promise((resolve, reject) => {
    const req = request({ socketPath, path, method, agent: false }, async res => {
      try {
        let texte = '';
        for await (const partie of res) texte += partie;
        resolve({ statut: res.statusCode, texte, entetes: res.headers });
      } catch (e) { reject(e); }
    });
    req.once('error', reject);
    req.end();
  });
}

test('le proxy indépendant filtre les méthodes, les routes et l’inspection de Docker', async t => {
  const dossier = await mkdtemp('/tmp/iportail-proxy-fixture-');
  const socketMoteur = join(dossier, 'moteur.sock'), socketProxy = join(dossier, 'proxy.sock');
  const appels = [];
  const moteur = createServer((req, res) => {
    appels.push([req.method, req.url]);
    res.writeHead(200, { 'Content-Type': 'application/json' }).end(JSON.stringify({
      Name: '/collecte', RestartCount: 2, State: { Status: 'running', Health: { Status: 'healthy', Log: ['sortie-fictive'] } },
      Config: { Image: 'collecte:v1', ExposedPorts: { '80/tcp': {} }, Env: ['VARIABLE=valeur-fictive'], Cmd: ['commande-fictive'] },
      NetworkSettings: { Networks: { service: { IPAddress: '192.0.2.2' } }, Ports: { '80/tcp': [{ HostPort: '9999' }] } },
      Mounts: [{ Type: 'bind', Source: '/hote/repertoire-fictif', Destination: '/racine/cache', RW: false }],
    }));
  }).listen(socketMoteur);
  const proxy = creerProxyDocker({ socketMoteur }).listen(socketProxy);
  t.after(async () => {
    await Promise.all([proxy, moteur].map(s => new Promise(resolve => { s.close(resolve); s.closeAllConnections(); })));
    await rm(dossier, { recursive: true, force: true });
  });
  await Promise.all([once(moteur, 'listening'), once(proxy, 'listening')]);

  const inspection = '/containers/collecte/json';
  assert.equal((await demander(socketProxy, inspection, 'POST')).statut, 403);
  assert.equal((await demander(socketProxy, '/version')).statut, 403);
  assert.equal((await demander(socketProxy, inspection + '?details=1')).statut, 403);
  assert.deepEqual(appels, []);
  const resultat = await demander(socketProxy, inspection);
  assert.deepEqual(appels, [['GET', inspection]]);
  assert.equal(resultat.statut, 200);
  assert.equal(resultat.entetes['x-iportail-docker-proxy'], '1');
  assert.deepEqual(JSON.parse(resultat.texte).Mounts, [{ Type: 'bind', RW: false, Destination: 'cache' }]);
  assert.equal(JSON.parse(resultat.texte).State.Health.Status, 'healthy');
  assert.doesNotMatch(resultat.texte, /fictif|192\.0\.2\.|9999|\/racine/);
});


test('suggestions Docker : projection stricte, identités exactes et noms homonymes', async (t) => {
  const conteneur = (id, groupe, nom, cible = id) => ({
    Names: ['/' + cible],
    Labels: { 'org.iportail.service.id': id, 'org.iportail.service.groupe': groupe, 'org.iportail.service.nom': nom,
      'org.iportail.service.url': 'https://exemple.invalid/prive', 'org.iportail.service.icone': '/exemple/interne',
      'org.iportail.service.commande': 'commande-fictive' },
    Mounts: [{ Source: '/exemple/montage' }],
  });
  const { sources, appels, changerStatut } = await fauxProxy(t, 403, {}, [
    conteneur('atelier-a', 'Utilitaires', 'Atelier'),
    conteneur('atelier-b', 'Utilitaires', 'Atelier'),
    conteneur('en-double', 'Utilitaires', 'Un'),
    conteneur('en-double', 'Médias', 'Deux'),
    conteneur('cartes', 'https://exemple.invalid', 'Cartes'),
    conteneur('affichage', 'Médias', '<b>Écran</b>'),
    conteneur('adresse', 'Médias', 'https://exemple.invalid'),
    conteneur('long', 'Médias', 'A'.repeat(41)),
    conteneur('avec/chemin', 'Médias', 'Chemin'),
    conteneur('atelier-a', 'Utilitaires', 'Mauvais conteneur', 'autre'),
  ]);
  t.mock.timers.enable({ apis: ['setInterval'] });
  t.after(() => sources.arreterDocker());
  await sources.demarrerDocker();
  const attendu = [
    { id: 'atelier-a', groupe: 'Utilitaires', nom: 'Atelier' },
    { id: 'atelier-b', groupe: 'Utilitaires', nom: 'Atelier' },
  ];
  const listes = await Promise.all(Array.from({ length: 10 }, () => sources.lireSuggestionsDocker()));
  assert.deepEqual(listes, Array(10).fill(attendu));
  assert.deepEqual(appels, [['POST', liste, ''], ['GET', liste, '']]);
  changerStatut(200);
  t.mock.timers.tick(60_000);
  await assert.rejects(sources.lireSuggestionsDocker(), { statut: 503 });
  assert.deepEqual(appels, [['POST', liste, ''], ['GET', liste, ''], ['POST', liste, '']]);
});

// Processus fictif : reproduit le noyau, qui retire les capacités dès que root quitte ses trois identifiants.
function processusFictif({ uid = 0, garderRoot = false } = {}) {
  const etat = { uid, euid: uid, gid: uid, egid: uid, groupes: [uid], appels: [] };
  return {
    etat,
    getuid: () => etat.uid, geteuid: () => etat.euid, getgid: () => etat.gid, getegid: () => etat.egid, getgroups: () => etat.groupes,
    setgroups(g) { if (etat.euid !== 0) throw new Error('EPERM'); etat.appels.push(['setgroups', g]); etat.groupes = g; },
    setgid(g) { if (etat.euid !== 0) throw new Error('EPERM'); etat.appels.push(['setgid', g]); etat.gid = etat.egid = g; },
    setuid(u) {
      if (etat.euid !== 0 && !garderRoot) throw new Error('EPERM');
      etat.appels.push(['setuid', u]); etat.uid = etat.euid = u;
    },
  };
}
const socketFictive = (gid) => () => ({ isSocket: () => true, gid });

test('le proxy lit le groupe de la socket puis quitte root sans retour possible', async () => {
  const { abandonnerPrivileges } = await import('../server/docker-proxy.js');
  const p = processusFictif();
  assert.equal(abandonnerPrivileges('/docker-moteur/docker.sock', p, socketFictive(998)), 998);
  assert.deepEqual(p.etat.appels, [['setgroups', [998]], ['setgid', 1000], ['setuid', 1000]]);
  assert.deepEqual([p.etat.uid, p.etat.euid, p.etat.gid, p.etat.egid, p.etat.groupes], [1000, 1000, 1000, 1000, [998]]);

  // Ancienne configuration : déjà 1000 avec group_add, rien ne change.
  const deja = processusFictif({ uid: 1000 });
  assert.equal(abandonnerPrivileges('/x', deja, () => { throw new Error('ne doit pas lire'); }), null);
  assert.deepEqual(deja.etat.appels, []);

  // Socket absente ou remplacée par un fichier : refus avant tout changement.
  assert.throws(() => abandonnerPrivileges('/x', processusFictif(), () => ({ isSocket: () => false, gid: 0 })), /absente/);
  assert.throws(() => abandonnerPrivileges('/x', processusFictif(), () => { throw Object.assign(new Error('ENOENT'), { code: 'ENOENT' }); }));

  // Un noyau qui laisserait revenir en root fait échouer le démarrage.
  assert.throws(() => abandonnerPrivileges('/x', processusFictif({ garderRoot: true }), socketFictive(998)), /incomplet/);
});
