import assert from 'node:assert/strict';
import test from 'node:test';
import { createServer } from 'node:http';
import { once } from 'node:events';
import { mkdtemp, rm } from 'node:fs/promises';
import { join } from 'node:path';
import { creerFichesConteneurs } from '../server/prive/sources/docker.js';

const date = 1_800_000_000_000;
const idImage = 'sha256:' + 'a'.repeat(64);
const ligne = (nom, etat = 'running') => ({ Names: ['/' + nom], State: etat, Created: date / 1000 - 2400 });
const inspecter = (nom, sante = 'healthy', etat = 'running', redemarrages = 2) => ({
  Name: '/' + nom, Image: idImage, RestartCount: redemarrages, State: {
    Status: etat, StartedAt: new Date(date - 500000).toISOString(), Health: { Status: sante, Log: [{ Output: 'jeton-fictif' }] },
  },
  Config: { Image: '192.0.2.23/registres/indexeur:stable', Env: ['TOKEN=jeton-fictif'],
    Cmd: ['commande-confidentielle'], ExposedPorts: { '80/tcp': {} } },
  HostConfig: { Memory: 512000, CpuQuota: 150000, CpuPeriod: 100000, RestartPolicy: { Name: 'always' } },
  NetworkSettings: { Ports: { '80/tcp': [{ HostIp: '192.0.2.88', HostPort: '9000' }] }, Networks: { prive: { IPAddress: '192.0.2.9' } } },
  Mounts: [{ Type: 'bind', Source: '/hote/prive', Destination: '/chemin/interne/cache', RW: false }],
});

test('le détail ne projette que les données autorisées et calcule les âges', async () => {
  const vus = [];
  const fiches = creerFichesConteneurs('/proxy/fictif', async ({ path, method }) => {
    assert.equal(method, 'GET');
    vus.push(path);
    if (path === '/containers/json?all=true') return [ligne('indexeur')];
    if (path === '/images/json') return [{ Id: idImage, Created: date / 1000 - 86400 }];
    return inspecter('indexeur', 'etat-inattendu');
  }, () => date);
  const fiche = await fiches.detail('indexeur');
  assert.deepEqual(vus.sort(), ['/containers/indexeur/json', '/containers/json?all=true', '/images/json'].sort());
  assert.deepEqual(fiche, { demo: false, nom: 'indexeur', etat: 'running', sante: 'inconnu', demarre: 500,
    redemarrages: 2, image: 'indexeur:stable', imageAge: 86400, ports: [{ conteneur: 80, protocole: 'tcp' }],
    limites: { memoire: 512000, cpu: 1.5 }, reseaux: ['prive'], montages: [{ type: 'bind', destination: 'cache', lectureSeule: true }],
    politiqueRedemarrage: 'always' });
  assert.doesNotMatch(JSON.stringify(fiche), /jeton-fictif|commande-confidentielle|192\.0\.2|\/hote|\/chemin|9000|TOKEN/);
  await assert.rejects(fiches.detail('absent'), { statut: 404 });
});

test('le résumé place les états problématiques avant les autres et dispose d’une démo', async () => {
  const fiches = creerFichesConteneurs('/proxy/fictif', async ({ path }) => {
    if (path.includes('?')) return [ligne('normal'), ligne('arrete', 'exited'), ligne('degrade'), ligne('cyclique')];
    const nom = path.split('/')[2];
    return inspecter(nom, nom === 'degrade' ? 'unhealthy' : 'healthy', nom === 'arrete' ? 'exited' : 'running', nom === 'cyclique' ? 3 : 1);
  }, () => date);
  const { elements } = await fiches.resume();
  assert.deepEqual(elements.map((c) => c.nom), ['degrade', 'arrete', 'cyclique', 'normal']);
  assert.equal(elements[0].age, 2400);
  assert.equal((await creerFichesConteneurs().resume()).demo, true);
});

test('le transport Unix refuse une inspection trop grosse ou redirigée', async (t) => {
  const dossier = await mkdtemp('/tmp/nexus-detail-');
  const socket = join(dossier, 'proxy.sock');
  let mode = 'grand';
  const proxy = createServer((req, res) => {
    res.setHeader('X-Iportail-Docker-Proxy', '1');
    if (req.url === '/containers/indexeur/json') {
      if (mode === 'grand') return res.writeHead(200, { 'Content-Type': 'application/json', 'Content-Length': 1048577 }).end(' ');
      return res.writeHead(302, { Location: '/autre' }).end();
    }
    assert.notEqual(req.url, '/autre');
    res.setHeader('Content-Type', 'application/json');
    res.end(JSON.stringify(req.url === '/images/json' ? [] : [ligne('indexeur')]));
  }).listen(socket);
  t.after(async () => {
    await new Promise((resolve) => { proxy.close(resolve); proxy.closeAllConnections(); });
    await rm(dossier, { recursive: true, force: true });
  });
  await once(proxy, 'listening');
  const fiches = creerFichesConteneurs(socket);
  await assert.rejects(fiches.detail('indexeur'), { statut: 503 });
  mode = 'redirection';
  await assert.rejects(fiches.detail('indexeur'), { statut: 503 });
});
