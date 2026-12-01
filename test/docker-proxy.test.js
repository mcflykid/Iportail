import assert from 'node:assert/strict';
import { once } from 'node:events';
import { mkdtemp, rm } from 'node:fs/promises';
import { createServer, request } from 'node:http';
import { join } from 'node:path';
import test from 'node:test';
import { creerProxyDocker } from '../server/docker-proxy.js';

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
