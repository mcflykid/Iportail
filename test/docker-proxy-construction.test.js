// #741 : un proxy de lecture Docker resté sur une ancienne image retirait les empreintes (RepoDigests) ; toutes les
// images restaient « mise à jour inconnue » sans explication. Le proxy annonce maintenant sa construction, et le portail
// signale l'écart (journal, Réglages) et la raison des « inconnu ».
import assert from 'node:assert/strict';
import { once } from 'node:events';
import { mkdtemp, rm } from 'node:fs/promises';
import { createServer, request } from 'node:http';
import { join } from 'node:path';
import test from 'node:test';
import { construction, creerProxyDocker, ENTETE_CONSTRUCTION_PROXY } from '../server/docker-proxy.js';
import { creerConteneurs, creerFichesConteneurs } from '../server/prive/sources/docker.js';
import { creerVerificateurImages } from '../server/prive/sources/maj-images.js';
import paquet from '../package.json' with { type: 'json' };

const ID_IMAGE = 'sha256:' + '7'.repeat(64);
const IMAGE = 'ghcr.io/exemple/service:stable';

async function serveur(t, nom, gerer) {
  const dossier = await mkdtemp('/tmp/iportail-construction-');
  const socket = join(dossier, nom + '.sock');
  const s = createServer(gerer).listen(socket);
  t.after(async () => { await new Promise((r) => { s.close(r); s.closeAllConnections(); }); await rm(dossier, { recursive: true, force: true }); });
  await once(s, 'listening');
  return socket;
}

test('construction : révision de l’image si elle est valide, sinon version du paquet', () => {
  assert.equal(construction({ IPORTAIL_REVISION: 'abcdef0123456789abcdef0123456789abcdef01' }), 'abcdef012345');
  for (const r of [undefined, '', 'main', 'ABCDEF0123456789', '1234'.repeat(20)]) assert.equal(construction({ IPORTAIL_REVISION: r }), paquet.version, String(r));
});

test('le proxy de lecture annonce sa construction sur chaque réponse, refus compris', async (t) => {
  const moteur = await serveur(t, 'moteur', (_req, res) => res.writeHead(200, { 'Content-Type': 'application/json' }).end('[]'));
  const dossier = await mkdtemp('/tmp/iportail-construction-');
  const socketProxy = join(dossier, 'proxy.sock');
  const proxy = creerProxyDocker({ socketMoteur: moteur }).listen(socketProxy);
  t.after(async () => { await new Promise((r) => { proxy.close(r); proxy.closeAllConnections(); }); await rm(dossier, { recursive: true, force: true }); });
  await once(proxy, 'listening');
  for (const [methode, chemin, statut] of [['GET', '/images/json', 200], ['POST', '/images/json', 403]]) {
    const entete = await new Promise((resolve, reject) => {
      const req = request({ socketPath: socketProxy, path: chemin, method: methode, agent: false }, (res) => {
        res.resume(); assert.equal(res.statusCode, statut); resolve(res.headers[ENTETE_CONSTRUCTION_PROXY]);
      });
      req.once('error', reject); req.end();
    });
    assert.equal(entete, construction(), methode + ' ' + chemin);
  }
});

test('proxy sur une autre image : signalé une fois au journal, dans les listes et dans la raison des « inconnu »', async (t) => {
  let annonce = 'ancienne'; // 'ancienne' : aucun en-tête, comme un proxy antérieur au contrôle.
  const socket = await serveur(t, 'proxy', (req, res) => {
    const entetes = { 'X-Iportail-Docker-Proxy': '1', 'Content-Type': 'application/json', ...(annonce === 'ancienne' ? {} : { [ENTETE_CONSTRUCTION_PROXY]: annonce }) };
    const corps = req.url === '/containers/json?all=true' ? [{ Id: 'c1', Names: ['/exemple-web'], State: 'running', Status: 'Up', Created: 1 }]
      // Proxy antérieur : les images arrivent sans le champ RepoDigests.
      : req.url === '/images/json' ? [{ Id: ID_IMAGE, Created: 1, RepoTags: [IMAGE], ...(annonce === 'ancienne' ? {} : { RepoDigests: [] }) }]
        : req.url === '/containers/exemple-web/json' ? { Name: '/exemple-web', Id: 'c1', Image: ID_IMAGE, State: { Status: 'running' }, RestartCount: 0, Config: { Image: IMAGE } }
          : {};
    res.writeHead(200, entetes).end(JSON.stringify(corps));
  });
  const journal = [];
  const majImages = creerVerificateurImages({ transport: () => async () => { throw new Error('aucun registre attendu'); } });
  const fiches = creerFichesConteneurs(socket, undefined, Date.now, undefined, { journal: (l) => journal.push(l), majImages });
  const premier = await fiches.resume();
  assert.equal(premier.proxyPerime, true);
  await majImages.attendre();
  const { elements } = await fiches.resume();
  assert.deepEqual([elements[0].maj, elements[0].majMotif], ['inconnu', 'proxy-perime']);
  assert.equal((await creerConteneurs(socket)()).proxyPerime, true, 'Réglages lit prive/conteneurs');
  assert.deepEqual(journal, ['[docker] Proxy de lecture Docker sur une autre image que le portail : mettez son conteneur à jour avec la même image.']);
  annonce = construction();
  const ensuite = await fiches.resume();
  assert.equal(ensuite.proxyPerime, undefined);
  assert.equal((await creerConteneurs(socket)()).proxyPerime, undefined);
  assert.equal(journal.at(-1), '[docker] Proxy de lecture Docker à jour.');
  assert.equal(journal.length, 2);
});
