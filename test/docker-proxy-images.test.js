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
        resolve({ statut: res.statusCode, texte });
      } catch (e) { reject(e); }
    });
    req.once('error', reject);
    req.end();
  });
}

test('le proxy ne laisse passer que la liste des images, avec ses empreintes, et refuse toute écriture ou installation', async t => {
  const dossier = await mkdtemp('/tmp/iportail-proxy-fixture-');
  const socketMoteur = join(dossier, 'moteur.sock'), socketProxy = join(dossier, 'proxy.sock');
  const appels = [];
  const empreinte = 'exemple/service@sha256:' + 'a'.repeat(64);
  const moteur = createServer((req, res) => {
    appels.push([req.method, req.url]);
    res.writeHead(200, { 'Content-Type': 'application/json' }).end(JSON.stringify([{
      Id: 'sha256:' + 'b'.repeat(64), Created: 1, RepoTags: ['exemple/service:1'], RepoDigests: [empreinte, 42],
      Labels: { secret: 'valeur-fictive' }, Size: 10,
    }]));
  }).listen(socketMoteur);
  const proxy = creerProxyDocker({ socketMoteur }).listen(socketProxy);
  t.after(async () => {
    await Promise.all([proxy, moteur].map(s => new Promise(resolve => { s.close(resolve); s.closeAllConnections(); })));
    await rm(dossier, { recursive: true, force: true });
  });
  await Promise.all([once(moteur, 'listening'), once(proxy, 'listening')]);

  const interdits = [['POST', '/images/json'], ['DELETE', '/images/json'], ['POST', '/images/create?fromImage=exemple%2Fservice&tag=2'],
    ['GET', '/images/create?fromImage=exemple'], ['GET', '/images/' + 'b'.repeat(64) + '/json'], ['GET', '/images/exemple/service/json'],
    ['GET', '/distribution/exemple/service/json'], ['GET', '/images/json?all=1'], ['POST', '/images/exemple/push']];
  for (const [methode, chemin] of interdits) assert.equal((await demander(socketProxy, chemin, methode)).statut, 403, methode + ' ' + chemin);
  assert.deepEqual(appels, []);
  const resultat = await demander(socketProxy, '/images/json');
  assert.equal(resultat.statut, 200);
  assert.deepEqual(JSON.parse(resultat.texte), [{ Id: 'sha256:' + 'b'.repeat(64), Created: 1, RepoTags: ['exemple/service:1'], RepoDigests: [empreinte] }]);
});
