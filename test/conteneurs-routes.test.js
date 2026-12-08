import assert from 'node:assert/strict';
import { once } from 'node:events';
import { mkdtemp, rm } from 'node:fs/promises';
import { createServer } from 'node:http';
import { join } from 'node:path';
import test from 'node:test';
import { creerApplication } from './serveur-fixture.mjs';

const RESUME = '/admin/api/prive/conteneurs-resume';
const DETAIL = '/admin/api/prive/conteneur/';
const NOM = 'collecte-' + 'x'.repeat(54);
const MAINTENANT = Math.floor(Date.now() / 1000);
const IMAGE = 'sha256:' + 'a'.repeat(64);

async function ecouter(serveur, socket) {
  serveur.listen(...(socket ? [socket] : [0, '127.0.0.1']));
  await once(serveur, 'listening');
  return socket ?? 'http://127.0.0.1:' + serveur.address().port;
}
const fermer = (s) => new Promise((resolve) => { s.close(resolve); s.closeAllConnections(); });

test('les routes conteneurs vérifient la session, le nom, la méthode et la projection sur un proxy Unix local', async (t) => {
  const dossier = await mkdtemp('/tmp/nexus-routes-');
  const socket = join(dossier, 'proxy.sock');
  const vus = [];
  const maintenant = Date.now();
  t.mock.method(Date, 'now', () => maintenant);
  const proxy = createServer((req, res) => {
    res.setHeader('X-Iportail-Docker-Proxy', '1');
    vus.push([req.method, req.url]);
    const donnees = req.url === '/containers/json?all=true'
      ? [{ Names: ['/' + NOM], State: 'running', Created: MAINTENANT - 500 }]
      : req.url === '/images/json' ? [{ Id: IMAGE, Created: MAINTENANT - 1200 }]
        : req.url === '/containers/' + NOM + '/json' ? {
          Name: '/' + NOM, Image: IMAGE, RestartCount: 4,
          State: { Status: 'running', Health: { Status: 'unhealthy', Log: [{ Output: 'trace-fictive' }] } },
          Config: { Env: ['EXEMPLE=jeton-fictif'], Image: '192.0.2.23/atelier:stable', ExposedPorts: { '8080/tcp': {} } },
          Mounts: [{ Type: 'bind', Source: '/hote/dossier-fictif', Destination: '/interne/cache', RW: false }],
          NetworkSettings: { Networks: { echantillon: { IPAddress: '192.0.2.4' } } },
        } : null;
    res.writeHead(donnees ? 200 : 404, { 'Content-Type': 'application/json' }).end(JSON.stringify(donnees));
  });
  await ecouter(proxy, socket);
  const app = creerApplication({ dossierDonnees: dossier, env: { ROLE: 'tout', DOCKER_SOCKET: socket }, journal() {} });
  const [admin, publication] = await Promise.all([ecouter(app.admin), ecouter(app.publique)]);
  t.after(async () => {
    await Promise.all([fermer(app.admin), fermer(app.publique)]);
    if (proxy.listening) await fermer(proxy);
    await app.supervision.arreter();
    await rm(dossier, { recursive: true, force: true });
  });

  const cookie = app.auth.nomCookie + '=' + app.auth.creerSession().jeton;
  const connecter = (chemin, method = 'GET') => fetch(admin + chemin, { headers: { cookie }, method });
  for (const chemin of [DETAIL + NOM, RESUME]) {
    assert.equal((await fetch(admin + chemin)).status, 401);
    assert.equal((await fetch(publication + chemin, { headers: { cookie } })).status, 404);
    assert.equal((await connecter(chemin, 'HEAD')).status, 404);
  }
  for (const nom of ['nom%20invalide', 'a%2Fb', '-invalide', 'a'.repeat(64)]) {
    const r = await connecter(DETAIL + nom);
    assert.equal(r.status, 404);
    assert.deepEqual(await r.json(), { erreur: 'Introuvable' });
  }
  assert.deepEqual(await (await connecter('/admin/api/prive/suggestions-docker')).json(), { suggestions: [] });
  assert.deepEqual(vus, []);
  assert.equal((await connecter(DETAIL + 'absent')).status, 404);

  const fiche = await connecter(DETAIL + NOM);
  assert.equal(fiche.status, 200);
  assert.equal(fiche.headers.get('cache-control'), 'no-store');
  const detail = await fiche.json();
  assert.deepEqual(Object.keys(detail).sort(), ['demo', 'nom', 'etat', 'sante', 'demarre', 'redemarrages', 'image',
    'imageAge', 'ports', 'limites', 'reseaux', 'montages', 'politiqueRedemarrage'].sort());
  assert.equal(detail.nom, NOM);
  assert.equal(detail.image, 'atelier:stable');
  assert.ok(Number.isSafeInteger(detail.imageAge) && detail.imageAge >= 1200);
  assert.deepEqual(detail.montages, [{ type: 'bind', destination: 'cache', lectureSeule: true }]);
  assert.doesNotMatch(JSON.stringify(detail), /EXEMPLE|jeton-fictif|trace-fictive|192\.0\.2|\/hote|dossier-fictif|\/interne/);

  await fermer(proxy);
  for (const chemin of [DETAIL + NOM, RESUME]) {
    const r = await connecter(chemin);
    assert.equal(r.status, 200, 'la lecture récente est partagée avec les autres vues');
    await r.json();
  }
  assert.deepEqual(vus.map(([, chemin]) => chemin).sort(),
    ['/containers/json?all=true', '/containers/' + NOM + '/json', '/images/json'].sort());
  // Après la fermeture du proxy, le cache partagé continue de servir le dernier relevé connu
  // (contrat stale-while-revalidate des widgets) sans attendre une collecte vouée à l'échec.
  for (const chemin of [DETAIL + NOM, RESUME]) {
    const r = await connecter(chemin);
    assert.equal(r.status, 200, 'le dernier relevé reste servi pendant la panne');
    assert.equal(r.headers.get('cache-control'), 'no-store');
    await r.json();
  }
  // Sans aucun relevé préalable, la même lecture reste stricte : 503, jamais de démonstration privée.
  const { creerSourcesPrivees } = await import('../server/prive/sources/index.js');
  const sansReleve = creerSourcesPrivees({ env: { DOCKER_SOCKET: join(dossier, 'absent.sock') }, journal() {} });
  await assert.rejects(sansReleve.lire('conteneur-detail', NOM), { statut: 503 });
});

test('le résumé privé donne les noms réutilisables par la route du détail', async (t) => {
  const dossier = await mkdtemp('/tmp/nexus-resume-');
  const socket = join(dossier, 'proxy.sock');
  const proxy = createServer((req, res) => {
    res.setHeader('X-Iportail-Docker-Proxy', '1');
    const donnees = req.url === '/containers/json?all=true'
      ? [{ Names: ['/' + NOM], State: 'running', Created: MAINTENANT - 500 }]
      : { Name: '/' + NOM, RestartCount: 4, State: { Status: 'running', Health: { Status: 'unhealthy' } } };
    res.writeHead(200, { 'Content-Type': 'application/json' }).end(JSON.stringify(donnees));
  });
  await ecouter(proxy, socket);
  const app = creerApplication({ dossierDonnees: dossier, env: { ROLE: 'tout', DOCKER_SOCKET: socket }, journal() {} });
  const admin = await ecouter(app.admin);
  t.after(async () => {
    await Promise.all([fermer(app.admin), fermer(proxy)]);
    await app.supervision.arreter();
    await rm(dossier, { recursive: true, force: true });
  });
  const cookie = app.auth.nomCookie + '=' + app.auth.creerSession().jeton;
  const r = await fetch(admin + RESUME, { headers: { cookie } });
  assert.equal(r.status, 200);
  assert.equal(r.headers.get('cache-control'), 'no-store');
  const { demo, elements } = await r.json();
  assert.equal(demo, false);
  assert.equal(elements.length, 1);
  assert.deepEqual(elements[0], { nom: NOM, etat: 'running', sante: 'defaillant', redemarrages: 4, age: elements[0].age });
  assert.ok(Number.isSafeInteger(elements[0].age) && elements[0].age >= 500);
  const fiche = await fetch(admin + DETAIL + elements[0].nom, { headers: { cookie } });
  assert.equal(fiche.status, 200);
});

test('les données Docker de démonstration restent réservées à l’essai local', async (t) => {
  for (const dev of [false, true]) {
    const dossier = await mkdtemp('/tmp/nexus-demo-docker-');
    const app = creerApplication({ dossierDonnees: dossier, env: dev ? { DEV: '1' } : {}, journal() {} });
    const admin = await ecouter(app.admin);
    t.after(async () => {
      await fermer(app.admin);
      await app.supervision.arreter();
      await rm(dossier, { recursive: true, force: true });
    });
    const cookie = app.auth.nomCookie + '=' + app.auth.creerSession().jeton;
    for (const chemin of [RESUME, DETAIL + 'bibliotheque-demo']) {
      const r = await fetch(admin + chemin, { headers: { cookie } });
      assert.equal(r.status, dev ? 200 : 503);
      if (dev) assert.equal((await r.json()).demo, true);
      else assert.deepEqual(await r.json(), { erreur: 'Indisponible' });
    }
  }
});


test('suggestions Docker : lecture authentifiée, sans ajout ni projection publique', async (t) => {
  const dossier = await mkdtemp('/tmp/nexus-suggestions-');
  const socket = join(dossier, 'partage.sock');
  const chemin = '/admin/api/prive/suggestions-docker';
  const id = 'collecte-fictive', nom = 'Collecte fictive';
  const appels = [];
  const proxy = createServer((req, res) => {
    appels.push([req.method, req.url]);
    const labels = { 'org.iportail.service.id': id, 'org.iportail.service.groupe': 'Utilitaires', 'org.iportail.service.nom': nom,
      'org.iportail.service.entete': 'entete-fictive', 'org.iportail.service.url': 'https://exemple.invalid/non-publier' };
    res.writeHead(req.method === 'GET' ? 200 : 403, { 'Content-Type': 'application/json' })
      .end(req.method === 'GET' ? JSON.stringify([{ Names: ['/' + id], Labels: labels, State: 'running' }]) : '{}');
  });
  await ecouter(proxy, socket);
  const app = creerApplication({ dossierDonnees: dossier, env: {
    ROLE: 'tout', DEV: '1', AUTH_DESACTIVEE: '1', DOCKER_SOCKET: socket, DOCKER_PROXY_PARTAGE: '1',
  }, journal() {} });
  const [admin, public_] = await Promise.all([ecouter(app.admin), ecouter(app.publique)]);
  t.after(async () => {
    await Promise.all([fermer(app.admin), fermer(app.publique)]);
    if (proxy.listening) await fermer(proxy);
    await app.supervision.arreter();
    await rm(dossier, { recursive: true, force: true });
  });
  const cookie = app.auth.nomCookie + '=' + app.auth.creerSession().jeton;
  const headers = { cookie };
  assert.equal((await fetch(admin + chemin)).status, 401);
  assert.equal((await fetch(public_ + chemin, { headers })).status, 404);
  assert.equal((await fetch(admin + chemin + '?chemin=fictif', { headers })).status, 400);
  const ok = await fetch(admin + chemin, { headers });
  assert.equal(ok.status, 200);
  assert.equal(ok.headers.get('cache-control'), 'no-store');
  assert.deepEqual(await ok.json(), { suggestions: [{ id, groupe: 'Utilitaires', nom }] });

  const disposition = await (await fetch(admin + '/admin/api/disposition', { headers })).json();
  assert.doesNotMatch(JSON.stringify(disposition.widgets), /collecte-fictive|Collecte fictive/);
  const vitrine = await (await fetch(public_ + '/api/disposition', { headers })).json();
  assert.doesNotMatch(JSON.stringify(vitrine), /collecte-fictive|Collecte fictive|entete-fictive|non-publier/);
  assert.equal((await fetch(admin + chemin, { method: 'HEAD', headers })).status, 405);
  const etat = await (await fetch(admin + '/admin/api/etat', { headers })).json();
  assert.equal((await fetch(admin + chemin, { method: 'POST', headers: { ...headers, origin: admin, 'x-csrf': etat.csrf } })).status, 405);
  assert.deepEqual(appels, [['POST', '/containers/json?all=true'], ['GET', '/containers/json?all=true']]);
  await fermer(proxy);
  const panne = await fetch(admin + chemin, { headers });
  assert.equal(panne.status, 503);
  assert.doesNotMatch(await panne.text(), /collecte-fictive|entete-fictive|\.sock/);
});
