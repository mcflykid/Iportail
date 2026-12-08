import assert from 'node:assert/strict';
import { once } from 'node:events';
import { mkdtemp, readFile, rm, stat } from 'node:fs/promises';
import { createServer } from 'node:http';
import { join } from 'node:path';
import test from 'node:test';
import { creerApplication } from './serveur-fixture.mjs';

const RACINE = '/admin/api/prive/decouverte-conteneurs';
const HOSTILE = '<img src=x onerror=alert(1)>';
const TROP_LONG = 'a'.repeat(200);

const fermer = (s) => new Promise((resolve) => { s.close(resolve); s.closeAllConnections(); });
const ecouter = async (serveur) => {
  serveur.listen(0, '127.0.0.1');
  await once(serveur, 'listening');
  return 'http://127.0.0.1:' + serveur.address().port;
};

// Proxy Docker fictif : n'accepte que la lecture et garde la trace de chaque requête reçue.
async function demarrer(t, conteneurs, { reutiliser } = {}) {
  const dossier = reutiliser ?? await mkdtemp('/tmp/iportail-decouverte-');
  const socket = join(dossier, 'proxy.sock');
  const requetes = [];
  const proxy = createServer((req, res) => {
    requetes.push([req.method, req.url]);
    res.setHeader('X-Iportail-Docker-Proxy', '1');
    const liste = req.method === 'GET' && req.url === '/containers/json?all=true';
    res.writeHead(liste ? 200 : 403, { 'Content-Type': 'application/json' }).end(JSON.stringify(liste ? conteneurs : {}));
  });
  proxy.listen(socket);
  await once(proxy, 'listening');
  const app = creerApplication({ dossierDonnees: dossier, env: { ROLE: 'tout', DOCKER_SOCKET: socket }, journal() {} });
  const [admin, publique] = [await ecouter(app.admin), await ecouter(app.publique)];
  const session = app.auth.creerSession();
  let arrete = false;
  const arreter = async () => {
    if (arrete) return;
    arrete = true;
    await Promise.all([fermer(app.admin), fermer(app.publique), fermer(proxy)]);
    await app.supervision.arreter();
  };
  t.after(async () => {
    await arreter();
    if (!reutiliser) await rm(dossier, { recursive: true, force: true });
  });
  const cookie = app.auth.nomCookie + '=' + session.jeton;
  const etat = await (await fetch(admin + '/admin/api/etat', { headers: { cookie } })).json();
  const entetes = { cookie, origin: admin, 'x-csrf': etat.csrf, 'content-type': 'application/json' };
  const poster = (action, corps) => fetch(admin + RACINE + '/' + action, { method: 'POST', headers: entetes, body: JSON.stringify(corps) });
  const lire = async () => (await fetch(admin + RACINE, { headers: { cookie } })).json();
  return { app, admin, publique, cookie, entetes, poster, lire, requetes, dossier, arreter };
}
const ligne = (nom, State = 'running') => ({ Id: 'id-' + nom, Names: ['/' + nom], State, Status: 'Up' });

test('un conteneur démarré sans widget est proposé, un arrêté ou Home Assistant non', async (t) => {
  const { lire, requetes } = await demarrer(t, [ligne('exemple-web'), ligne('exemple-media'), ligne('exemple-arrete', 'exited'),
    ligne('homeassistant')]);
  const r = await lire();
  assert.equal(r.disponible, true);
  assert.deepEqual(r.propositions, [{ nom: 'exemple-media', service: '' }, { nom: 'exemple-web', service: '' }]);
  assert.ok(requetes.every(([methode]) => methode === 'GET'), 'aucune écriture vers le proxy Docker');
});

test('un conteneur déjà présent sur l’accueil n’est pas proposé', async (t) => {
  const { app, admin, cookie, entetes, lire } = await demarrer(t, [ligne('exemple-web'), ligne('exemple-media')]);
  const d = structuredClone(app.stockage.lire());
  d.rev = (await (await fetch(admin + '/admin/api/disposition', { headers: { cookie } })).json()).rev;
  d.widgets['ctr-exemple-web'] = { type: 'prive-conteneur', label: 'Web', config: { conteneur: 'exemple-web' } };
  d.pages[2].elements.push({ type: 'widget', id: 'ctr-exemple-web', col: 0, lig: 14, w: 2, h: 2 });
  const put = await fetch(admin + '/admin/api/disposition', { method: 'PUT', headers: entetes, body: JSON.stringify(d) });
  assert.equal(put.status, 200, await put.clone().text());
  assert.deepEqual((await lire()).propositions, [{ nom: 'exemple-media', service: '' }]);
});

test('un refus est mémorisé par nom et survit au redémarrage, accepter vérifie la proposition', async (t) => {
  const premier = await demarrer(t, [ligne('exemple-web'), ligne('exemple-media')]);
  assert.equal((await premier.poster('accepter', { nom: 'absent' })).status, 404);
  const accepte = await premier.poster('accepter', { nom: 'exemple-web' });
  assert.deepEqual(await accepte.json(), { proposition: { nom: 'exemple-web', service: '' } });
  assert.equal((await premier.poster('refuser', { nom: 'exemple-web' })).status, 200);
  assert.deepEqual((await premier.lire()).propositions.map((p) => p.nom), ['exemple-media']);
  const fichier = join(premier.dossier, 'decouverte-conteneurs.json');
  assert.deepEqual(JSON.parse(await readFile(fichier, 'utf8')), { version: 1, refuses: ['exemple-web'] });
  assert.equal((await stat(fichier)).mode & 0o777, 0o600);
  await premier.arreter();
  // Même nom avec un autre identifiant éphémère, après redémarrage : toujours refusé.
  const second = await demarrer(t, [{ ...ligne('exemple-web'), Id: 'autre-id' }, ligne('exemple-media')], { reutiliser: premier.dossier });
  assert.deepEqual((await second.lire()).propositions.map((p) => p.nom), ['exemple-media']);
  assert.equal((await second.poster('reinitialiser', {})).status, 200);
  assert.deepEqual((await second.lire()).propositions.map((p) => p.nom), ['exemple-media', 'exemple-web']);
});

test('accepter, refuser et réinitialiser exigent session, origine exacte et jeton CSRF', async (t) => {
  const { admin, cookie, entetes, poster, lire } = await demarrer(t, [ligne('exemple-web')]);
  const corps = JSON.stringify({ nom: 'exemple-web' });
  for (const action of ['accepter', 'refuser', 'reinitialiser']) {
    const url = admin + RACINE + '/' + action;
    const sans = (retirer) => Object.fromEntries(Object.entries(entetes).filter(([cle]) => cle !== retirer));
    assert.equal((await fetch(url, { method: 'POST', headers: sans('cookie'), body: corps })).status, 401, 'sans session');
    assert.equal((await fetch(url, { method: 'POST', headers: sans('origin'), body: corps })).status, 403, 'sans origine');
    assert.equal((await fetch(url, { method: 'POST', headers: { ...entetes, origin: 'http://exemple.invalid' }, body: corps })).status, 403, 'origine étrangère');
    assert.equal((await fetch(url, { method: 'POST', headers: sans('x-csrf'), body: corps })).status, 403, 'sans CSRF');
    assert.equal((await fetch(url, { method: 'POST', headers: { ...entetes, 'x-csrf': 'faux' }, body: corps })).status, 403, 'CSRF faux');
    assert.equal((await fetch(url, { headers: { cookie } })).status, 405, 'GET refusé');
  }
  assert.equal((await fetch(admin + RACINE)).status, 401);
  assert.equal((await fetch(admin + RACINE, { method: 'POST', headers: entetes, body: '{}' })).status, 405);
  assert.equal((await poster('refuser', { nom: 'a/b' })).status, 400);
  assert.equal((await poster('refuser', { nom: 'exemple-web', autre: 1 })).status, 400);
  assert.deepEqual((await lire()).propositions.map((p) => p.nom), ['exemple-web'], 'aucun refus enregistré par les essais refusés');
});

test('le rôle public ne voit ni propositions ni noms de conteneurs', async (t) => {
  const { publique, cookie, entetes } = await demarrer(t, [ligne('exemple-web')]);
  for (const [methode, chemin] of [['GET', ''], ['POST', '/refuser'], ['POST', '/accepter']]) {
    const r = await fetch(publique + RACINE + chemin, { method: methode, headers: entetes, ...(methode === 'POST' && { body: '{"nom":"exemple-web"}' }) });
    assert.ok([404, 405].includes(r.status));
    assert.doesNotMatch(await r.text(), /exemple-web/);
  }
  const vitrine = await (await fetch(publique + '/api/disposition', { headers: { cookie } })).text();
  assert.doesNotMatch(vitrine, /exemple-web/);
});

test('les noms hostiles ou trop longs sont écartés', async (t) => {
  const { lire, poster } = await demarrer(t, [ligne(HOSTILE), ligne(TROP_LONG), ligne('exemple-web')]);
  assert.deepEqual((await lire()).propositions.map((p) => p.nom), ['exemple-web']);
  assert.equal((await poster('refuser', { nom: HOSTILE })).status, 400);
  assert.equal((await poster('refuser', { nom: TROP_LONG })).status, 400);
});
