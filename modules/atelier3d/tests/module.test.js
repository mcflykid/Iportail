import { test } from 'node:test';
import assert from 'node:assert/strict';
import { cp, mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { creerApplication } from '../../../test/serveur-fixture.mjs';
import { appsNativesVisibles } from '../../../web/public/affichage.js';
import { definirModules } from '../../../web/public/modules-apps.js';
import { qualifierEtat } from '../module.mjs';

const assets = '/app/modules/atelier3d/';
const route = '/admin/api/prive/atelier3d/';

async function demarrer(t, { desactive = '', omis = false, python = '/chemin-fictif/python', env = {} } = {}) {
  const dossierDonnees = await mkdtemp(join(tmpdir(), 'nx-test-3d-'));
  const racineModules = omis ? join(dossierDonnees, 'modules') : undefined;
  if (omis) {
    await mkdir(racineModules);
    await cp(new URL('../../meteo/', import.meta.url), join(racineModules, 'meteo'), { recursive: true });
  }
  const app = creerApplication({ dossierDonnees, racineModules, role: 'tout', journal() {}, env: {
    DEV: '1', MODULES_DESACTIVES: desactive, ATELIER3D_PYTHON: python, ...env,
  } });
  const serveurs = [app.publique, app.admin];
  await Promise.all(serveurs.map(s => new Promise(ok => s.listen(0, '127.0.0.1', ok))));
  t.after(async () => {
    await app.arreterModules();
    await Promise.all(serveurs.map(s => new Promise(ok => { s.close(ok); s.closeAllConnections(); })));
    await rm(dossierDonnees, { recursive: true, force: true });
  });
  const s = app.auth.creerSession();
  const headers = { cookie: app.auth.nomCookie + '=' + s.jeton };
  return { publique: 'http://127.0.0.1:' + app.publique.address().port,
    admin: 'http://127.0.0.1:' + app.admin.address().port, headers, csrf: app.auth.session({ headers }).csrf };
}

test('Atelier 3D est installé dans la Bibliothèque privée et protège les ressources et les lectures', async t => {
  const { publique, admin, headers, csrf } = await demarrer(t, { env: { AUTH_DESACTIVEE: '1' } });
  const actifs = await fetch(admin + '/admin/api/prive/modules', { headers }).then(r => r.json());
  definirModules(actifs.modules);
  assert.ok(appsNativesVisibles({ session: true, privees: true }).some(([id]) => id === 'systeme:atelier3d'));
  assert.ok(!appsNativesVisibles().some(([id]) => id === 'systeme:atelier3d'));
  const local = await fetch(admin + '/admin/api/prive/modules').then(r => r.json());
  assert.ok(!local.modules.includes('atelier3d'));
  for (const chemin of [assets + 'atelier3d.js', assets + 'atelier3d.css', route + 'etat']) {
    assert.equal((await fetch(publique + chemin, { headers })).status, 404);
    assert.equal((await fetch(admin + chemin)).status, 401);
    assert.equal((await fetch(admin + chemin, { headers })).status, chemin.endsWith('etat') ? 503 : 200);
  }
  assert.equal((await fetch(admin + route + 'atelier3d.js', { headers })).status, 404);
  assert.equal((await fetch(admin + route + 'etat?cible=autre', { headers })).status, 400);
  const historique = route + 'historique?page=1&imprimante=' + 'a'.repeat(32);
  assert.equal((await fetch(publique + historique, { headers })).status, 404);
  assert.equal((await fetch(admin + historique)).status, 401);
  assert.equal((await fetch(admin + historique + '&page=2', { headers })).status, 400);
  assert.equal((await fetch(admin + historique, { method: 'POST', headers })).status, 403);
  assert.equal((await fetch(admin + historique, {
    method: 'POST', headers: { ...headers, Origin: admin, 'X-CSRF': csrf },
  })).status, 405);
  const reponse = await fetch(admin + route + 'etat', { headers });
  assert.equal(reponse.status, 503);
  assert.deepEqual(await reponse.json(), { etat: 'lecteur_indisponible' });
  assert.equal((await fetch(admin + route + 'compte', {
    method: 'POST', headers: { ...headers, Origin: admin, 'Content-Type': 'application/json' },
    body: JSON.stringify({ email: 'test@example.invalid', password: 'fictif' }),
  })).status, 403);
  assert.equal((await fetch(admin + route + 'compte', {
    method: 'POST', headers: { ...headers, Origin: 'https://autre.invalid', 'X-CSRF': csrf },
  })).status, 403);
  assert.equal((await fetch(admin + route + 'compte', {
    method: 'POST', headers: { ...headers, Origin: admin, 'X-CSRF': csrf, 'Content-Type': 'application/json' },
    body: JSON.stringify({ email: 'test@example.invalid', password: '' }),
  })).status, 400);
  assert.equal((await fetch(admin + route + 'chauffage', { headers })).status, 404);
  for (const action of ['reconnexion', 'imprimante']) {
    assert.equal((await fetch(admin + route + action, { method: 'POST' })).status, 401);
    assert.equal((await fetch(admin + route + action, {
      method: 'POST', headers: { ...headers, Origin: admin },
    })).status, 403);
    assert.equal((await fetch(admin + route + action, {
      method: 'POST', headers: { ...headers, Origin: 'https://autre.invalid', 'X-CSRF': csrf },
    })).status, 403);
    assert.equal((await fetch(admin + route + action, { headers })).status, 405);
  }
});

test('Atelier désactivé retire ses routes et sa tuile, en gardant le portail et ses autres modules', async t => {
  const { admin, headers } = await demarrer(t, { desactive: 'atelier3d' });
  const actifs = await fetch(admin + '/admin/api/prive/modules', { headers }).then(r => r.json());
  definirModules(actifs.modules);
  assert.ok(actifs.modules.includes('fichiers'));
  assert.ok(!appsNativesVisibles({ session: true, privees: true }).some(([id]) => id === 'systeme:atelier3d'));
  assert.equal((await fetch(admin + route + 'etat', { headers })).status, 404);
  assert.equal((await fetch(admin + assets + 'atelier3d.js', { headers })).status, 404);
  assert.equal((await fetch(admin + '/health')).status, 200);
});

test('sans dossier Atelier dans la construction, Météo et le portail répondent', async t => {
  const { admin, publique, headers } = await demarrer(t, { omis: true });
  const actifs = await fetch(admin + '/admin/api/prive/modules', { headers }).then(r => r.json());
  assert.deepEqual(actifs.modules, ['meteo']);
  assert.equal((await fetch(publique + '/app/modules/meteo/meteo.js')).status, 200);
  assert.equal((await fetch(admin + route + 'etat', { headers })).status, 404);
  assert.equal((await fetch(admin + '/health')).status, 200);
});

test('socket macOS et reconnexion sans imprimante ni transmission de son ancienne clé', async t => {
  const labo = await mkdtemp('/tmp/nx-atelier-');
  const precedent = process.env.TMPDIR;
  t.after(async () => {
    if (precedent === undefined) delete process.env.TMPDIR;
    else process.env.TMPDIR = precedent;
    await rm(labo, { recursive: true, force: true });
  });
  process.env.TMPDIR = join(labo, 'temporaire-'.repeat(10));
  await mkdir(process.env.TMPDIR);
  const moteur = join(labo, 'moteur.cjs'), lanceur = join(labo, 'lanceur');
  await writeFile(moteur, `
    const socket = process.argv[2];
    if (Buffer.byteLength(socket) >= 104) process.exit(1);
    if (process.env.ANYCUBIC_CLIENT_FILE !== '/profil-fictif/client.json' ||
        process.env.ANYCUBIC_MQTT_DIR !== '/mqtt-fictif') process.exit(1);
    require('node:http').createServer(async (req, res) => {
      if (req.url === '/historique?page=2&imprimante=' + 'a'.repeat(32) && req.method === 'GET') {
        return res.end(JSON.stringify({ etat: 'disponible', impressions: [], suite: false }));
      }
      if (req.url === '/reconnexion' && req.method === 'POST' && !req.headers['x-printer-key']) {
        let recu = '';
        for await (const bloc of req) recu += bloc;
        if (recu !== '{}') res.statusCode = 422;
        return res.end(JSON.stringify({ diagnostic: 'donnee-fictive-interne' }));
      }
      res.end(JSON.stringify({ etat: 'kobra_introuvable', imprimantes: [], machine: {}, ace: { boitiers: [] } }));
    }).listen(socket);
  `);
  await writeFile(lanceur, `#!/bin/sh\nexec "${process.execPath}" "${moteur}" "$3"\n`, { mode: 0o700 });
  const { admin, headers, csrf } = await demarrer(t, { python: lanceur, env: {
    ANYCUBIC_CLIENT_FILE: '/profil-fictif/client.json', ANYCUBIC_MQTT_DIR: '/mqtt-fictif',
  } });
  const reponse = await fetch(admin + route + 'etat', { headers });
  assert.equal(reponse.status, 200);
  const etat = await reponse.json();
  assert.equal(etat.etat, 'kobra_introuvable');
  assert.deepEqual(etat.imprimantes, []);
  assert.match(etat.version, /^\d+\.\d+\.\d+$/);
  const historique = await fetch(admin + route + 'historique?page=2&imprimante=' + 'a'.repeat(32), { headers });
  assert.equal(historique.status, 200);
  assert.equal(historique.headers.get('Cache-Control'), 'private, no-store');
  assert.deepEqual(await historique.json(), { etat: 'disponible', impressions: [], suite: false });
  for (const ancienne of [{}, { 'X-Printer-Key': 'ancienne-fictive' }]) {
    const reconnexion = await fetch(admin + route + 'reconnexion', {
      method: 'POST', headers: { ...headers, ...ancienne, Origin: admin, 'X-CSRF': csrf },
    });
    assert.equal(reconnexion.status, 200);
    assert.equal(reconnexion.headers.get('Cache-Control'), 'private, no-store');
    assert.deepEqual(await reconnexion.json(), { ok: true });
  }
});

test('la vraie route qualifie chaque mesure et archive les valeurs après déconnexion', () => {
  const brut = { etat: 'disponible', mqtt: 'mqtt_connecte', machine: {
    buse_c: { valeur: 22, source: 'cloud_http', horodatage: '2026-11-30T12:00:01.000Z' },
    plateau_c: { valeur: 20, source: 'cloud_http', horodatage: '2026-11-30T12:00:00.000Z' },
  }, ace: { etat: 'ace_identifie', boitiers: [{ modele: 'ACE 2 Pro', mesures: {
    humidite_pct: { valeur: 0, source: 'cloud_mqtt', horodatage: '2026-11-30T12:05:00.000Z' },
  } }] } };
  const maintenant = Date.parse('2026-11-30T12:05:00.000Z');
  const etat = qualifierEtat(brut, maintenant);
  assert.equal(etat.machine.buse_c.fraicheur, 'fraiche');
  assert.equal(etat.machine.plateau_c.fraicheur, 'ancienne');
  assert.equal(etat.ace.boitiers[0].mesures.humidite_pct.valeur, 0);
  assert.equal(qualifierEtat({ ...brut, mqtt: 'mqtt_refuse' }, maintenant)
    .ace.boitiers[0].mesures.humidite_pct.fraicheur, 'archive');
  assert.equal(qualifierEtat({ ...brut, etat: 'session_refusee' }, maintenant)
    .machine.buse_c.fraicheur, 'archive');
});
