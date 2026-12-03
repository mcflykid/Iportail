import assert from 'node:assert/strict';
import { once } from 'node:events';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { createServer } from 'node:http';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { creerSourcesPrivees } from '../server/prive/sources/index.js';

const SECRET = 'fictif-aucun-acces';
const COMPTE = '0'.repeat(32);
const TUNNEL = '00000000-0000-4000-8000-000000000000';

async function preparer(t, repondre) {
  const dossier = await mkdtemp(join(tmpdir(), 'portail-p10-'));
  t.after(() => rm(dossier, { recursive: true, force: true }));
  const appels = [];
  const serveur = createServer((req, res) => {
    appels.push({ url: req.url, methode: req.method, headers: req.headers });
    repondre(new URL(req.url, 'http://localhost'), res);
  });
  serveur.listen(0, '127.0.0.1');
  await once(serveur, 'listening');
  t.after(() => new Promise((resolve) => {
    serveur.close(resolve);
    serveur.closeAllConnections();
  }));
  return { dossier, appels, adresse: 'http://127.0.0.1:' + serveur.address().port };
}

function json(res, donnees) {
  res.writeHead(200, { 'Content-Type': 'application/json' }).end(JSON.stringify(donnees));
}

function valeurs(service) {
  assert.equal(service.demo, false);
  assert.equal(service.etat, 'ok');
  return Object.fromEntries(service.valeurs.map(({ libelle, valeur }) => [libelle, valeur]));
}

test('Beszel Agent ne déclenche aucune lecture, même avec son ancienne configuration', async () => {
  const sources = creerSourcesPrivees({
    env: { BESZEL_URL: 'http://beszel.example.test', BESZEL_AGENT_ID: 'agentfictif0001' },
    appelerHttp() { assert.fail('aucune requête Beszel Agent attendue'); },
  });
  await assert.rejects(sources.lire('service', 'beszelagent'), { statut: 404 });
});

test('les nouvelles tuiles disposent de données de démonstration', async () => {
  const sources = creerSourcesPrivees({ env: {} });
  for (const nom of ['dockhand', 'cloudflared', 'beszel', 'synology', 'crossseed']) {
    const donnees = await sources.lire('service', nom);
    assert.equal(donnees.demo, true);
    assert.ok(donnees.valeurs.length >= 2 && donnees.valeurs.length <= 4);
  }
});

test('chaque widget appelle les lectures attendues sans renvoyer les identifiants ni les champs internes', async (t) => {
  const { dossier, adresse, appels } = await preparer(t, (url, res) => {
    const path = url.pathname;
    if (path === '/crossseed/api/ping') return res.writeHead(200).end();
    if (path === '/dockhand/api/dashboard/stats') return json(res, [
      { containers: { running: 9, total: 11, stopped: 1, paused: 1, pendingUpdates: 1 }, host: SECRET },
      { containers: { running: 2, total: 3, pendingUpdates: 2 } },
    ]);
    if (path === '/beszel/api/collections/systems/records') {
      return json(res, { totalItems: url.searchParams.has('filter') ? 6 : 7, items: [] });
    }
    if (path === '/synology/webapi/entry.cgi') {
      if (url.searchParams.get('api') === 'SYNO.Core.System.Utilization') {
        return json(res, { success: true, data: { cpu: { user_load: 12, system_load: 4 }, memory: { real_usage: 23 } } });
      }
      if (url.searchParams.has('type')) return json(res, { success: true, data: {
        vol_info: [{ name: SECRET, used_size: '500', total_size: '1500' }],
      } });
      return json(res, { success: true, data: { up_time: '50:12:00' } });
    }
    if (path === '/client/v4/accounts/' + COMPTE + '/cfd_tunnel/' + TUNNEL) {
      return json(res, { success: true, result: { status: 'healthy', name: SECRET } });
    }
    if (path.endsWith('/cfd_tunnel/' + TUNNEL + '/connections')) {
      return json(res, { success: true, result: [{ id: SECRET, conns: [{ origin_ip: '192.0.2.8' }] }] });
    }
    res.writeHead(404).end();
  });
  for (const cle of ['dockhand-token', 'cloudflared-token', 'beszel-token', 'synology-sid']) {
    await writeFile(join(dossier, cle), SECRET);
  }
  const env = { SECRETS_PRIVE_DIR: dossier, CLOUDFLARED_ACCOUNT_ID: COMPTE, CLOUDFLARED_TUNNEL_ID: TUNNEL };
  for (const service of ['dockhand', 'beszel', 'synology', 'crossseed']) {
    env[service.toUpperCase() + '_URL'] = adresse + '/' + service;
  }
  const destinations = [];
  const sources = creerSourcesPrivees({ env, journal() {}, appelerHttp(url, options) {
    destinations.push(url);
    const destination = new URL(url);
    return fetch(destination.hostname === 'api.cloudflare.com' ? adresse + destination.pathname : url, options);
  } });
  const attendus = {
    dockhand: { 'En cours d’exécution': 11, Arrêtés: 3, 'Mises à jour en attente': 3 },
    cloudflared: { Statut: 'Healthy', 'IP publique': '192.0.2.8', Connexions: 1 },
    beszel: { Systèmes: '7', 'En ligne': '6' },
    synology: { 'Démarré depuis': 2, Disponible: 1000, CPU: 16, RAM: 23 },
  };
  for (const [nom, attendu] of Object.entries(attendus)) {
    const donnees = await sources.lire('service', nom);
    assert.deepEqual(valeurs(donnees), attendu, nom);
    if (nom === 'synology') {
      assert.deepEqual(Object.fromEntries(donnees.valeurs.map(({ libelle, unite }) => [libelle, unite])), {
        'Démarré depuis': 'jours', Disponible: 'TiB', CPU: '%', RAM: '%',
      });
    }
    assert.doesNotMatch(JSON.stringify(donnees), /fictif-aucun-acces/);
    if (nom !== 'cloudflared') assert.doesNotMatch(JSON.stringify(donnees), /192\.0\.2\.8/);
  }
  const crossseed = valeurs(await sources.lire('service', 'crossseed'));
  assert.equal(crossseed.État, 'Disponible');
  assert.match(crossseed['Réponse HTTP'], /^\d+ ms$/);
  assert.ok(appels.every(({ methode, url }) => methode === 'GET' && !url.includes(SECRET)));
  assert.equal(appels.find(({ url }) => url.startsWith('/synology/')).headers.cookie, 'id=' + SECRET);
  assert.equal(appels.find(({ url }) => url.startsWith('/beszel/')).headers.authorization, SECRET);
  assert.ok(destinations.filter((url) => url.includes('cloudflare')).every((url) => url.startsWith('https://api.cloudflare.com/')));
  const avant = appels.length;
  await sources.lire('service', 'dockhand');
  assert.equal(appels.length, avant);
});

test('échec amont, corps démesuré et redirection restent génériques avec le transport réel', async (t) => {
  let mode = 'erreur';
  let retourRedirection = 0;
  const service = await preparer(t, (url, res) => {
    if (url.pathname === '/redirection') { retourRedirection++; return json(res, []); }
    if (mode === 'erreur') return res.writeHead(403).end(SECRET);
    if (mode === 'redirection') return res.writeHead(302, { Location: '/redirection' }).end();
    res.writeHead(200, { 'Content-Type': 'application/json' });
    res.write('[');
    res.end(' '.repeat(1024 * 1024) + SECRET + ']');
  });
  await writeFile(join(service.dossier, 'dockhand-token'), SECRET);
  const messages = [];
  for (mode of ['erreur', 'volume', 'redirection']) {
    const sources = creerSourcesPrivees({
      env: { DOCKHAND_URL: service.adresse, SECRETS_PRIVE_DIR: service.dossier },
      journal: (m) => messages.push(m),
    });
    await assert.rejects(sources.lire('service', 'dockhand'), { statut: 503, message: 'Source privée indisponible' });
  }
  assert.equal(retourRedirection, 0);
  assert.equal(messages.length, 3);
  assert.ok(messages.every((message) => !message.includes(SECRET) && !message.includes(service.adresse)));
});

test('Dockhand et Synology : connexion par utilisateur + mot de passe, session en mémoire, rien d’affiché', async () => {
  const { creerLecteurInfrastructure } = await import('../server/prive/sources/infrastructure.js');
  const json = (o, type = 'application/json', extra = {}) => new Response(JSON.stringify(o), { status: 200, headers: { 'content-type': type, ...extra } });
  const vus = [];
  const dockhand = async (url, options) => {
    const u = new URL(url); vus.push(options.method + ' ' + u.pathname);
    if (u.pathname === '/api/auth/login') {
      assert.deepEqual(JSON.parse(options.body), { username: 'moi', password: 'pw-dock' });
      const h = new Headers({ 'content-type': 'application/json' }); h.append('set-cookie', 'dockhand_session=abc123def456; Path=/; HttpOnly');
      return new Response('{"success":true}', { status: 200, headers: h });
    }
    assert.match(options.headers.Cookie, /dockhand_session=abc123def456/);
    return json([{ containers: { running: 5, total: 7, pendingUpdates: 2 } }]);
  };
  const lireDock = creerLecteurInfrastructure('dockhand', { DOCKHAND_URL: 'http://dockhand:3000', DOCKHAND_USERNAME: 'moi', DOCKHAND_PASSWORD: 'pw-dock' }, dockhand);
  const rd = await lireDock();
  assert.equal(rd.length, 3); assert.ok(!JSON.stringify(rd).includes('pw-dock') && !JSON.stringify(rd).includes('abc123'));
  await lireDock();
  assert.equal(vus.filter((v) => v.includes('auth/login')).length, 1, 'une seule connexion');
  const dsm = async (url, options) => {
    const u = new URL(url);
    if (u.pathname === '/webapi/auth.cgi') { assert.match(String(options.body), /passwd=pw-dsm/); return json({ success: true, data: { sid: 'SID123456789' } }, 'text/plain'); }
    assert.equal(options.headers.Cookie, 'id=SID123456789');
    const api = u.searchParams.get('api');
    if (api === 'SYNO.Core.System.Utilization') return json({ success: true, data: { cpu: { user_load: 2, system_load: 1 }, memory: { real_usage: 15 } } }, 'text/plain');
    return json({ success: true, data: u.searchParams.get('type') ? { vol_info: [{ total_size: '4000000000000', used_size: '1000000000000' }] } : { up_time: '1296:10:00' } }, 'text/plain');
  };
  const lireNas = creerLecteurInfrastructure('synology', { SYNOLOGY_URL: 'https://192.0.2.29:12646', SYNOLOGY_USERNAME: 'lecture', SYNOLOGY_PASSWORD: 'pw-dsm' }, dsm);
  const rn = await lireNas();
  assert.equal(rn[0][1], 54); assert.ok(!JSON.stringify(rn).includes('pw-dsm') && !JSON.stringify(rn).includes('SID123'));
});

test('caméra : image fixe lue avec les identifiants en en-tête, types et taille contrôlés', async () => {
  const { creerCamera } = await import('../server/prive/sources/camera.js');
  const vus = [];
  const appeler = async (url, options) => { vus.push([String(url), options.headers?.Authorization]); return new Response(Buffer.from([0xff, 0xd8, 0xff, 0xd9]), { status: 200, headers: { 'content-type': 'image/jpeg' } }); };
  const lire = creerCamera({ CAMERA_CHAMBRE_URL: 'http://moi:secret@192.0.2.39/snap.jpg' }, appeler);
  assert.equal((await lire()).length, 4);
  assert.equal(vus[0][0], 'http://192.0.2.39/snap.jpg');
  assert.equal(vus[0][1], 'Basic ' + Buffer.from('moi:secret').toString('base64'));
  await lire();
  assert.equal(vus.length, 1, 'une seule requête vers la caméra pour des demandes rapprochées');
  const mauvais = creerCamera({ CAMERA_CHAMBRE_URL: 'http://192.0.2.39/x' }, async () => new Response('<html>', { status: 200, headers: { 'content-type': 'text/html' } }));
  await assert.rejects(mauvais());
  assert.equal(creerCamera({}), null);
  assert.equal(creerCamera({ CAMERA_CHAMBRE_URL: 'ftp://x' }), null);
});

test('Hue : appairage par le bouton du pont, lampes et commande en direct', async () => {
  const { creerHue, appairerHue } = await import('../server/prive/sources/hue.js');
  const vus = [];
  const reponse = (o, st = 200) => new Response(JSON.stringify(o), { status: st, headers: { 'content-type': 'application/json' } });
  const ID = '11111111-1111-1111-1111-111111111111', DEV = '22222222-2222-2222-2222-222222222222';
  const pont = async (url, options) => {
    const u = new URL(url); vus.push([options?.method || 'GET', u.pathname]);
    if (u.pathname === '/api') return reponse(vus.filter((v) => v[1] === '/api').length === 1 ? [{ error: { type: 101 } }] : [{ success: { username: 'CLE'.repeat(10) } }]);
    assert.equal(options.headers['hue-application-key'], 'cle-hue');
    if (u.pathname.endsWith('/resource/light')) return reponse({ data: [{ id: ID, owner: { rid: DEV }, metadata: { name: 'Salle de bain' }, on: { on: true }, dimming: { brightness: 60 }, color_temperature: {} }] });
    if (u.pathname.endsWith('/resource/room')) return reponse({ data: [{ metadata: { name: 'Salle de bain bas' }, children: [{ rtype: 'device', rid: DEV }] }] });
    if (u.pathname.endsWith('/zigbee_connectivity')) return reponse({ data: [{ owner: { rid: DEV }, status: 'connected' }] });
    if (options.method === 'PUT') { assert.deepEqual(JSON.parse(options.body), { on: { on: false } }); return reponse({ errors: [], data: [] }); }
    throw new Error('route inattendue ' + u.pathname);
  };
  const ecrits = [];
  const coffre = { ecrire: (n, v) => ecrits.push([n, v]) };
  assert.equal(await appairerHue({ HUE_URL: 'https://192.0.2.19' }, coffre, pont), 'attente');
  assert.equal(await appairerHue({ HUE_URL: 'https://192.0.2.19' }, coffre, pont), 'ok');
  assert.equal(ecrits[0][0], 'HUE_APP_KEY');
  const hue = creerHue({ HUE_URL: 'https://192.0.2.19', HUE_APP_KEY: 'cle-hue' }, pont);
  const lampes = await hue.lampes();
  assert.deepEqual(lampes, [{ id: 'hue:' + ID, nom: 'Salle de bain', piece: 'Salle de bain bas', etat: 'on', luminosite: 60, capacites: { luminosite: true, blanc: true, couleur: false } }]);
  await hue.commander('hue:' + ID, 'basculer');
  await assert.rejects(hue.commander('hue:../../x', 'basculer'), { statut: 404 });
  assert.equal(creerHue({ HUE_URL: 'https://x' }), null);
});
