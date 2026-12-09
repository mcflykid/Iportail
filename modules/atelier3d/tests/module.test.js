import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { execFile } from 'node:child_process';
import { chmod, cp, lstat, mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { request } from 'node:http';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { promisify } from 'node:util';
import { fileURLToPath } from 'node:url';
import { creerApplication } from '../../../test/serveur-fixture.mjs';
import { creerCoffre } from '../../../server/prive/coffre.js';
import { creerPortabiliteCoffre } from '../../../server/prive/coffre-portable.js';
import { emballerMateriel } from '../../../server/prive/coffre-materiel-atelier3d.js';
import { materielMqttFictif } from '../../../test/exemples/coffre-portable/materiel-mqtt.mjs';
import { appsNativesVisibles } from '../../../web/public/affichage.js';
import { definirModules } from '../../../web/public/modules-apps.js';
import { qualifierEtat } from '../module.mjs';
import { socketInstallation } from '../installation-locale.mjs';

const assets = '/app/modules/atelier3d/';
const route = '/admin/api/prive/atelier3d/';

async function demarrer(t, { desactive = '', omis = false, modulesActifs = omis ? undefined : ['atelier3d'], python = '/chemin-fictif/python', env = {}, initialiser, dossier,
  journal = () => {} } = {}) {
  const dossierDonnees = dossier ?? await mkdtemp(join(tmpdir(), 'nx-test-3d-'));
  await initialiser?.(dossierDonnees);
  const racineModules = omis ? join(dossierDonnees, 'modules') : undefined;
  if (omis) {
    await mkdir(racineModules);
    await cp(new URL('../../meteo/', import.meta.url), join(racineModules, 'meteo'), { recursive: true });
  }
  const app = creerApplication({ dossierDonnees, racineModules, modulesActifs, role: 'tout', journal, env: {
    DEV: '1', MODULES_DESACTIVES: desactive, ATELIER3D_PYTHON: python, ...env,
  } });
  const serveurs = [app.publique, app.admin];
  await Promise.all(serveurs.map(s => new Promise(ok => s.listen(0, '127.0.0.1', ok))));
  t.after(async () => {
    await app.arreterModules();
    await Promise.all(serveurs.map(s => new Promise(ok => { s.close(ok); s.closeAllConnections(); })));
    if (!dossier) await rm(dossierDonnees, { recursive: true, force: true });
  });
  const s = app.auth.creerSession();
  const headers = { cookie: app.auth.nomCookie + '=' + s.jeton };
  return { dossierDonnees, publique: 'http://127.0.0.1:' + app.publique.address().port,
    admin: 'http://127.0.0.1:' + app.admin.address().port, serveurAdmin: app.admin, headers, csrf: app.auth.session({ headers }).csrf };
}

test('la visionneuse Agora et sa copie vérifiée exigent une session réelle et isolent la CSP', async t => {
  const { publique, admin, headers } = await demarrer(t, { env: { AUTH_DESACTIVEE: '1' } });
  const chemins = ['camera/visionneuse', 'camera/agora-4.24.10.js'];
  for (const chemin of chemins) {
    assert.equal((await fetch(publique + route + chemin, { headers })).status, 404);
    assert.equal((await fetch(admin + route + chemin)).status, 401);
    assert.equal((await fetch(admin + route + chemin + '?url=https://exemple.invalid', { headers })).status, 400);
  }
  const accueil = await fetch(admin + '/admin/', { headers });
  assert.doesNotMatch(accueil.headers.get('Content-Security-Policy'), /agora|sd-rtn|rtnsvc|rtesvc/);
  const vue = await fetch(admin + route + chemins[0], { headers });
  assert.equal(vue.status, 200);
  // Directive exacte : les passerelles Agora annoncent leur port (4710 relevé sur une instance réelle, #875).
  // Seuls les sous-domaines « edge » en wss reçoivent un port quelconque ; le reste garde le port 443.
  const connexions = vue.headers.get('Content-Security-Policy').split(';').map(d => d.trim())
    .find(d => d.startsWith('connect-src '));
  assert.equal(connexions, "connect-src 'self' https://*.agora.io wss://*.agora.io https://*.sd-rtn.com "
    + 'wss://*.sd-rtn.com https://*.rtnsvc.com wss://*.rtnsvc.com https://*.rtesvc.com wss://*.rtesvc.com '
    + 'wss://*.edge.agora.io:* wss://*.edge.sd-rtn.com:*');
  assert.doesNotMatch(connexions, / (wss?:|https?:|\*)( |$)/);
  assert.match(vue.headers.get('Content-Security-Policy'), /frame-ancestors 'self'/);
  assert.doesNotMatch(vue.headers.get('Content-Security-Policy'), /unsafe-|https:;/);
  assert.equal(vue.headers.get('Cache-Control'), 'private, no-store');
  assert.equal(vue.headers.get('X-Frame-Options'), 'SAMEORIGIN');
  const sdk = await fetch(admin + route + chemins[1], { headers });
  assert.equal(sdk.status, 200);
  const empreinte = createHash('sha384').update(Buffer.from(await sdk.arrayBuffer())).digest('base64');
  assert.match(await vue.text(), new RegExp('sha384-' + empreinte.replace(/[+]/g, '\\+')));
  assert.doesNotMatch(sdk.headers.get('Content-Security-Policy'), /agora|sd-rtn|rtnsvc|rtesvc/);
});

test('Atelier 3D est installé dans la Bibliothèque privée et protège les ressources et les lectures', async t => {
  const { publique, admin, headers, csrf } = await demarrer(t, { env: { AUTH_DESACTIVEE: '1' } });
  const actifs = await fetch(admin + '/admin/api/prive/modules', { headers }).then(r => r.json());
  definirModules(actifs.modules);
  assert.ok(appsNativesVisibles({ session: true, privees: true }).some(([id]) => id === 'systeme:atelier3d'));
  assert.ok(!appsNativesVisibles().some(([id]) => id === 'systeme:atelier3d'));
  const local = await fetch(admin + '/admin/api/prive/modules').then(r => r.json());
  assert.ok(!local.modules.includes('atelier3d'));
  for (const chemin of [assets + 'atelier3d.js', assets + 'atelier3d.css', assets + 'historique.js', route + 'etat']) {
    assert.equal((await fetch(publique + chemin, { headers })).status, 404);
    assert.equal((await fetch(admin + chemin)).status, 401);
    assert.equal((await fetch(admin + chemin, { headers })).status, chemin.endsWith('etat') ? 503 : 200);
  }
  assert.equal((await fetch(admin + route + 'atelier3d.js', { headers })).status, 404);
  assert.equal((await fetch(admin + route + 'etat?cible=autre', { headers })).status, 400);
  const apercu = route + 'apercu-impression?ref=' + 'a'.repeat(32);
  assert.equal((await fetch(publique + apercu, { headers })).status, 404);
  assert.equal((await fetch(admin + apercu)).status, 401);
  assert.equal((await fetch(admin + apercu + '&url=https://exemple.invalid/cube.png', { headers })).status, 400);
  assert.equal((await fetch(admin + route + 'apercu-impression?ref=../cube.png', { headers })).status, 400);
  for (const action of ['apercu', 'telechargement']) {
    const chemin = route + 'fichiers-cloud/' + action + '?ref=' + 'a'.repeat(32);
    assert.equal((await fetch(publique + chemin, { headers })).status, 404);
    assert.equal((await fetch(admin + chemin)).status, 401);
    assert.equal((await fetch(admin + chemin + '&url=https://exemple.invalid/a', { headers })).status, 400);
    assert.equal((await fetch(admin + chemin, { method: 'HEAD', headers })).status, 405);
  }
  const detail = route + 'historique/detail?ref=' + 'a'.repeat(32);
  assert.equal((await fetch(publique + detail, { headers })).status, 404);
  assert.equal((await fetch(admin + detail)).status, 401);
  assert.equal((await fetch(admin + detail + '&task_id=41', { headers })).status, 400);
  assert.equal((await fetch(admin + route + 'historique/detail?ref=41', { headers })).status, 400);
  const historique = route + 'historique?page=1&imprimante=' + 'a'.repeat(32);
  assert.equal((await fetch(publique + historique, { headers })).status, 404);
  assert.equal((await fetch(admin + historique)).status, 401);
  assert.equal((await fetch(admin + historique + '&page=2', { headers })).status, 400);
  assert.equal((await fetch(admin + historique, { method: 'POST', headers })).status, 403);
  assert.equal((await fetch(admin + historique, {
    method: 'POST', headers: { ...headers, Origin: admin, 'X-CSRF': csrf },
  })).status, 405);
  assert.equal((await fetch(publique + assets + 'parc.js', { headers })).status, 404);
  assert.equal((await fetch(admin + assets + 'parc.js')).status, 401);
  assert.equal((await fetch(publique + route + 'etat')).status, 404);
  const tendances = route + 'tendances?jours=7&imprimante=' + 'a'.repeat(32);
  assert.equal((await fetch(publique + tendances)).status, 404);
  assert.equal((await fetch(publique + tendances, { headers })).status, 404);
  assert.equal((await fetch(admin + tendances)).status, 401);
  assert.equal((await fetch(admin + tendances, { headers })).status, 503);
  assert.equal((await fetch(admin + tendances.replace('jours=7', 'jours=31'), { headers })).status, 400);
  assert.equal((await fetch(admin + tendances + '&jours=30', { headers })).status, 400);
  assert.equal((await fetch(admin + tendances, {
    method: 'POST', headers: { ...headers, Origin: admin, 'X-CSRF': csrf },
  })).status, 405);
  const filaments = route + 'filaments';
  const modifierFilaments = filaments + '/modifier';
  assert.equal((await fetch(publique + filaments, { headers })).status, 404);
  assert.equal((await fetch(admin + filaments)).status, 401);
  assert.equal((await fetch(admin + filaments + '?ref=../bobine.png', { headers })).status, 400);
  assert.equal((await fetch(admin + modifierFilaments, {
    method: 'POST', headers: { ...headers, Origin: admin },
  })).status, 403);
  assert.equal((await fetch(admin + modifierFilaments, {
    method: 'POST', headers: { ...headers, Origin: 'https://exemple.invalid', 'X-CSRF': csrf },
  })).status, 403);
  assert.equal((await fetch(admin + modifierFilaments, {
    method: 'GET', headers,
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
  for (const action of ['reconnexion', 'imprimante', 'certificats']) {
    assert.equal((await fetch(admin + route + action, { method: 'POST' })).status, 401);
    assert.equal((await fetch(admin + route + action, {
      method: 'POST', headers: { ...headers, Origin: admin },
    })).status, 403);
    assert.equal((await fetch(admin + route + action, {
      method: 'POST', headers: { ...headers, Origin: 'https://autre.invalid', 'X-CSRF': csrf },
    })).status, 403);
    if (action !== 'certificats') assert.equal((await fetch(admin + route + action, { headers })).status, 405);
  }
});

test('Atelier désactivé retire ses routes et sa tuile, en gardant le portail et ses autres modules', async t => {
  const { admin, headers } = await demarrer(t, { desactive: 'atelier3d' });
  const actifs = await fetch(admin + '/admin/api/prive/modules', { headers }).then(r => r.json());
  definirModules(actifs.modules);
  assert.ok(actifs.modules.includes('serveur'));
  assert.ok(!appsNativesVisibles({ session: true, privees: true }).some(([id]) => id === 'systeme:atelier3d'));
  assert.equal((await fetch(admin + route + 'etat', { headers })).status, 404);
  assert.equal((await fetch(admin + route + 'certificats', { headers })).status, 404);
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

test('le dépôt Cloud retourne 403 si les commandes sont absentes ou à 0', async t => {
  for (const env of [{}, { ATELIER3D_COMMANDES: '0' }]) {
    const { admin, headers, csrf } = await demarrer(t, { env });
    const rep = await fetch(admin + route + 'fichiers-cloud/envoi', {
      method: 'POST', headers: { ...headers, Origin: admin, 'X-CSRF': csrf,
        'Content-Type': 'application/octet-stream', 'X-Atelier-Fichier': 'fictif.gcode' },
      body: Buffer.from('G90'),
    });
    assert.equal(rep.status, 403);
  }
});

test('les originaux de l’historique restent privés et l’archive est en lecture seule par défaut', async t => {
  const { admin, publique, headers, csrf } = await demarrer(t, { env: { AUTH_DESACTIVEE: '1' } });
  const ref = 'a'.repeat(32), original = 'b'.repeat(64);
  const racine = route + 'historique/originaux';
  const q = '?ref=' + ref;
  for (const chemin of [racine + q, racine + '/telechargement' + q + '&original=' + original, assets + 'originaux.js']) {
    assert.equal((await fetch(publique + chemin)).status, 404);
    assert.equal((await fetch(publique + chemin, { headers })).status, 404);
    assert.equal((await fetch(admin + chemin)).status, 401);
  }
  for (const chemin of [racine + q + '&url=https://exemple.invalid/a',
    racine + '/telechargement' + q + '&original=../fictif.gcode']) {
    assert.equal((await fetch(admin + chemin, { headers })).status, 400);
  }
  const autorise = { ...headers, Origin: admin, 'X-CSRF': csrf };
  for (const [chemin, type, body] of [
    [racine + '/depot' + q, 'application/octet-stream', 'G28'],
    [racine + '/retirer' + q + '&original=' + original, 'application/json', '{}'],
  ]) {
    const poster = (origine, entetes) => fetch(origine + chemin, { method: 'POST', headers: {
      ...entetes, 'Content-Type': type, 'X-Atelier-Fichier': 'Cube.gcode',
    }, body });
    assert.equal((await poster(publique, autorise)).status, 405);
    assert.equal((await poster(admin, {})).status, 401);
    assert.equal((await poster(admin, { ...headers, Origin: admin })).status, 403);
    assert.equal((await poster(admin, autorise)).status, 403);
  }
  assert.equal((await fetch(admin + racine + '/retirer' + q + '&original=' + original, { headers })).status, 405);
});

test('le carnet d’entretien et ses écritures exigent une vraie session, la même origine et le CSRF', async t => {
  const { admin, publique, headers, csrf } = await demarrer(t, { env: { AUTH_DESACTIVEE: '1' } });
  const lecture = route + 'entretien?imprimante=' + 'a'.repeat(32);
  const modifier = route + 'entretien/modifier?imprimante=' + 'a'.repeat(32);
  for (const chemin of [lecture, assets + 'entretien.js']) {
    assert.equal((await fetch(publique + chemin)).status, 404);
    assert.equal((await fetch(publique + chemin, { headers })).status, 404);
    assert.equal((await fetch(admin + chemin)).status, 401);
  }
  assert.equal((await fetch(admin + lecture + '&fichier=notes.json', { headers })).status, 400);
  assert.equal((await fetch(admin + lecture + '&jour=2026-12-01', { headers })).status, 400);
  const ecrire = (origine, entetes, body = '{}') => fetch(origine + modifier, {
    method: 'POST', headers: { ...entetes, 'Content-Type': 'application/json' }, body,
  });
  const autorise = { ...headers, Origin: admin, 'X-CSRF': csrf };
  assert.equal((await ecrire(publique, autorise)).status, 405);
  assert.equal((await ecrire(admin, {})).status, 401);
  assert.equal((await ecrire(admin, { ...headers, Origin: admin })).status, 403);
  assert.equal((await ecrire(admin, { ...autorise, Origin: publique })).status, 403);
  assert.equal((await ecrire(admin, autorise, '[]')).status, 400);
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
      if (req.url === '/tendances?jours=7&imprimante=' + 'a'.repeat(32) && req.method === 'GET') {
        return res.end(JSON.stringify({ etat: 'disponible', historique_complet: false, jours: [] }));
      }
      if (req.url.startsWith('/entretien?imprimante=' + 'a'.repeat(32) + '&') && req.method === 'GET') {
        const contexte = new URL(req.url, 'http://lecteur.invalid').searchParams;
        return res.end(JSON.stringify({ aujourdhui: contexte.get('jour'), instant: contexte.get('instant') }));
      }
      if (req.url === '/filaments' && req.method === 'GET') {
        return res.end(JSON.stringify({ fiches: [{ id: 'a'.repeat(32), nom: 'Bobine fictive', locale: true }] }));
      }
      if (req.url === '/filaments/modifier' && req.method === 'POST') {
        let recu = '';
        for await (const bloc of req) recu += bloc;
        if (JSON.parse(recu).nom !== 'Bobine fictive') res.statusCode = 400;
        return res.end(JSON.stringify({ id: 'a'.repeat(32) }));
      }
      if (req.url === '/fichiers-cloud/envoi' && req.method === 'POST') {
        let recu = '';
        for await (const bloc of req) recu += bloc;
        if (recu !== ['G90', 'G1 X3'].join(String.fromCharCode(10)) ||
            req.headers['x-atelier-fichier'] !== 'Pi%C3%A8ce.gcode' || req.headers.cookie || req.headers['x-csrf']) {
          res.statusCode = 400;
          return res.end();
        }
        return res.end(JSON.stringify({ etat: 'indexe', reservation_liberee: true,
          reference: '5'.repeat(32), id_interne: 42, detail: 'a-exclure' }));
      }
      const archive = '/historique/originaux';
      const fiche = '?ref=' + 'a'.repeat(32);
      const original = '&original=' + 'c'.repeat(64);
      if (req.url === archive + fiche && req.method === 'GET') {
        return res.end(JSON.stringify({ originaux: [], octets_utilises: 0 }));
      }
      if (req.url === archive + '/depot' + fiche && req.method === 'POST') {
        let recu = '';
        for await (const bloc of req) recu += bloc;
        if (recu !== ['G90', 'G1 X3'].join(String.fromCharCode(10)) ||
            req.headers['x-atelier-fichier'] !== 'Pi%C3%A8ce.gcode.3mf' || req.headers.cookie || req.headers['x-csrf']) {
          res.statusCode = 400;
          return res.end();
        }
        return res.end(JSON.stringify({ etat: 'archive' }));
      }
      if (req.url === archive + '/telechargement' + fiche + original && req.method === 'GET') {
        res.writeHead(200, {
          'Content-Type': 'application/octet-stream', 'Content-Length': 3,
          'Content-Disposition': ['attachment; filename="original"', "filename*=UTF-8''Pi%C3%A8ce.gcode"].join('; '),
        });
        return res.end('G28');
      }
      if (req.url === archive + '/retirer' + fiche + original && req.method === 'POST') {
        let recu = '';
        for await (const bloc of req) recu += bloc;
        if (recu !== '{}') res.statusCode = 400;
        return res.end(JSON.stringify({ etat: 'retire' }));
      }
      if (req.url === '/fichiers-cloud/telechargement?ref=' + 'a'.repeat(32)) {
        res.writeHead(200, {
          'Content-Type': 'application/octet-stream', 'Content-Length': 8,
          'Content-Disposition': ['attachment; filename="fichier-cloud"', "filename*=UTF-8''Pi%C3%A8ce.gcode"].join('; '),
        });
        res.write('G28' + String.fromCharCode(10));
        return res.end('G90' + String.fromCharCode(10));
      }
      if (req.url === '/fichiers-cloud/telechargement?ref=' + 'b'.repeat(32)) {
        res.writeHead(302, { Location: 'https://exemple.invalid/fixture.gcode' });
        return res.end();
      }
      if (['/apercu-impression', '/fichiers-cloud/apercu'].some(a => req.url === a + '?ref=' + 'a'.repeat(32))) {
        return res.end(JSON.stringify({ png: 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAIAAACQd1PeAAAADElEQVR4nGP4z8AAAAMBAQDJ/pLvAAAAAElFTkSuQmCC' }));
      }
      if (req.url === '/historique/detail?ref=' + 'a'.repeat(32)) {
        return res.end(JSON.stringify({ etat: 'disponible', fiche: { nom: 'Cube fictif', grammes: 0 } }));
      }
      if (req.url === '/reconnexion' && req.method === 'POST' && !req.headers['x-printer-key']) {
        let recu = '';
        for await (const bloc of req) recu += bloc;
        if (recu !== '{}') res.statusCode = 422;
        return res.end(JSON.stringify({ diagnostic: 'donnee-fictive-interne' }));
      }
      res.end(JSON.stringify({ etat: 'kobra_introuvable', imprimantes: [], machine: {}, ace: { boitiers: [] },
        parc: { etat: 'disponible', imprimantes: [{ nom: 'Kobra fictive', etat: 'en_ligne' }], evenements: [] },
        alertes_thermiques: [{ zone: 'plateau', type: 'lente', id: 'a'.repeat(32), suspendue: true }] }));
    }).listen(socket);
  `);
  await writeFile(lanceur, `#!/bin/sh\nexec "${process.execPath}" "${moteur}" "$3"\n`, { mode: 0o700 });
  const { admin, publique, serveurAdmin, headers, csrf } = await demarrer(t, { python: lanceur, env: {
    ATELIER3D_COMMANDES: '1', ANYCUBIC_CLIENT_FILE: '/profil-fictif/client.json', ANYCUBIC_MQTT_DIR: '/mqtt-fictif',
  } });
  const reponse = await fetch(admin + route + 'etat', { headers });
  assert.equal(reponse.status, 200);
  const etat = await reponse.json();
  assert.equal(etat.etat, 'kobra_introuvable');
  assert.equal(etat.parc.imprimantes[0].nom, 'Kobra fictive');
  assert.deepEqual(etat.alertes_thermiques, [{ zone: 'plateau', type: 'lente', id: 'a'.repeat(32), suspendue: true }]);
  const apercu = await fetch(admin + route + 'apercu-impression?ref=' + 'a'.repeat(32), { headers });
  assert.equal(apercu.status, 200);
  assert.equal(apercu.headers.get('Content-Type'), 'image/png');
  assert.equal(apercu.headers.get('Cache-Control'), 'private, no-store');
  assert.equal(apercu.headers.get('X-Content-Type-Options'), 'nosniff');
  assert.equal(Buffer.from(await apercu.arrayBuffer()).subarray(0, 8).toString('hex'), '89504e470d0a1a0a');
  assert.deepEqual(etat.imprimantes, []);
  assert.match(etat.version, /^\d+\.\d+\.\d+$/);
  const cheminEnvoi = route + 'fichiers-cloud/envoi';
  const fichier = Buffer.from(['G90', 'G1 X3'].join(String.fromCharCode(10)));
  const entetesFichier = { 'Content-Type': 'application/octet-stream', 'X-Atelier-Fichier': 'Pi%C3%A8ce.gcode' };
  const envoyer = (url, entetes) => fetch(url, { method: 'POST', headers: entetes, body: fichier });
  const avecSession = { ...entetesFichier, ...headers, Origin: admin };
  const autorise = { ...avecSession, 'X-CSRF': csrf };
  assert.equal((await envoyer(publique + cheminEnvoi, autorise)).status, 405);
  assert.equal((await envoyer(admin + cheminEnvoi, entetesFichier)).status, 401);
  assert.equal((await envoyer(admin + cheminEnvoi, avecSession)).status, 403);
  assert.equal((await envoyer(admin + cheminEnvoi, { ...autorise, Origin: 'https://exemple.invalid' })).status, 403);
  assert.equal((await envoyer(admin + cheminEnvoi, { ...autorise, 'X-Atelier-Fichier': '..%2Ffictif.gcode' })).status, 400);
  assert.equal((await envoyer(admin + cheminEnvoi + '?url=https://exemple.invalid/a', autorise)).status, 400);
  const envoi = await envoyer(admin + cheminEnvoi, autorise);
  assert.equal(envoi.status, 200);
  assert.deepEqual(await envoi.json(), { etat: 'indexe', reservation_liberee: true, reference: '5'.repeat(32) });
  const archive = admin + route + 'historique/originaux';
  const refArchive = '?ref=' + 'a'.repeat(32), original = '&original=' + 'c'.repeat(64);
  const lectureArchive = await fetch(archive + refArchive, { headers });
  assert.equal(lectureArchive.status, 200);
  assert.equal(lectureArchive.headers.get('Cache-Control'), 'private, no-store');
  assert.deepEqual(await lectureArchive.json(), { originaux: [], octets_utilises: 0 });
  assert.equal((await envoyer(archive + '/depot' + refArchive, { ...autorise, Origin: publique })).status, 403);
  const archivee = await envoyer(archive + '/depot' + refArchive, { ...autorise, 'X-Atelier-Fichier': 'Pi%C3%A8ce.gcode.3mf' });
  assert.equal(archivee.status, 200);
  assert.deepEqual(await archivee.json(), { etat: 'archive' });
  const octetsOriginaux = await fetch(archive + '/telechargement' + refArchive + original, { headers });
  assert.equal(octetsOriginaux.status, 200);
  assert.equal(octetsOriginaux.headers.get('Content-Type'), 'application/octet-stream');
  assert.equal(octetsOriginaux.headers.get('Cache-Control'), 'private, no-store');
  assert.match(octetsOriginaux.headers.get('Content-Disposition'), /^attachment; filename="original"/);
  assert.equal(await octetsOriginaux.text(), 'G28');
  const retirer = (enTetes, corps) => fetch(archive + '/retirer' + refArchive + original, {
    method: 'POST', headers: { ...enTetes, 'Content-Type': 'application/json' }, body: JSON.stringify(corps),
  });
  assert.equal((await retirer({ ...headers, Origin: admin }, {})).status, 403);
  assert.equal((await retirer(autorise, { chemin: 'fictif' })).status, 400);
  assert.deepEqual(await (await retirer(autorise, {})).json(), { etat: 'retire' });
  const miniatureFichier = await fetch(admin + route + 'fichiers-cloud/apercu?ref=' + 'a'.repeat(32), { headers });
  assert.equal(miniatureFichier.status, 200);
  assert.equal(miniatureFichier.headers.get('Content-Type'), 'image/png');
  const octetsFichier = await fetch(admin + route + 'fichiers-cloud/telechargement?ref=' + 'a'.repeat(32), { headers });
  assert.equal(octetsFichier.status, 200);
  assert.equal(octetsFichier.headers.get('Content-Length'), '8');
  assert.match(octetsFichier.headers.get('Content-Disposition'), /Pi%C3%A8ce.gcode$/);
  assert.equal(octetsFichier.headers.get('Cache-Control'), 'private, no-store');
  assert.deepEqual((await octetsFichier.text()).split(String.fromCharCode(10)), ['G28', 'G90', '']);
  const refuse = await fetch(admin + route + 'fichiers-cloud/telechargement?ref=' + 'b'.repeat(32), { headers, redirect: 'manual' });
  assert.equal(refuse.status, 404);
  assert.equal(refuse.headers.has('Location'), false);
  const detail = await fetch(admin + route + 'historique/detail?ref=' + 'a'.repeat(32), { headers });
  assert.equal(detail.status, 200);
  assert.equal(detail.headers.get('Cache-Control'), 'private, no-store');
  assert.deepEqual(await detail.json(), { etat: 'disponible', fiche: { nom: 'Cube fictif', grammes: 0 } });
  const historique = await fetch(admin + route + 'historique?page=2&imprimante=' + 'a'.repeat(32), { headers });
  assert.equal(historique.status, 200);
  assert.equal(historique.headers.get('Cache-Control'), 'private, no-store');
  assert.deepEqual(await historique.json(), { etat: 'disponible', impressions: [], suite: false });
  const tendances = await fetch(admin + route + 'tendances?imprimante=' + 'a'.repeat(32) + '&jours=7', { headers });
  assert.equal(tendances.status, 200);
  assert.equal(tendances.headers.get('Cache-Control'), 'private, no-store');
  assert.deepEqual(await tendances.json(), { etat: 'disponible', historique_complet: false, jours: [] });
  const filaments = await fetch(admin + route + 'filaments', { headers });
  assert.equal(filaments.status, 200);
  assert.equal(filaments.headers.get('Cache-Control'), 'private, no-store');
  assert.equal((await filaments.json()).fiches[0].nom, 'Bobine fictive');
  const fiche = await fetch(admin + route + 'filaments/modifier', {
    method: 'POST', headers: { ...headers, Origin: admin, 'X-CSRF': csrf, 'Content-Type': 'application/json' },
    body: JSON.stringify({ action: 'enregistrer', nom: 'Bobine fictive', matiere: 'PLA' }),
  });
  assert.equal(fiche.status, 200);
  assert.equal((await fiche.json()).id, 'a'.repeat(32));
  for (const ancienne of [{}, { 'X-Printer-Key': 'ancienne-fictive' }]) {
    const reconnexion = await fetch(admin + route + 'reconnexion', {
      method: 'POST', headers: { ...headers, ...ancienne, Origin: admin, 'X-CSRF': csrf },
    });
    assert.equal(reconnexion.status, 200);
    assert.equal(reconnexion.headers.get('Cache-Control'), 'private, no-store');
    assert.deepEqual(await reconnexion.json(), { ok: true });
  }

  const dateEntretien = new Date('2026-11-30T23:30:00Z');
  t.mock.timers.enable({ apis: ['Date'], now: dateEntretien });
  try {
    const carnet = await fetch(admin + route + 'entretien?imprimante=' + 'a'.repeat(32), { headers });
    assert.equal(carnet.status, 200);
    assert.deepEqual(await carnet.json(), { aujourdhui: '2026-12-01', instant: String(dateEntretien.getTime() / 1000) });
  } finally {
    t.mock.timers.reset();
  }

  t.mock.timers.enable({ apis: ['setTimeout'] });
  try {
    const reception = new Promise(ok => serveurAdmin.once('request', ok));
    let envoiLent;
    const terminerEnvoi = new Promise((ok, echec) => {
      envoiLent = request(archive + '/depot' + refArchive, { method: 'POST', headers: {
        ...autorise, 'Content-Length': fichier.length, 'X-Atelier-Fichier': 'Pi%C3%A8ce.gcode.3mf',
      } }, reponse => reponse.resume().once('end', () => ok(reponse.statusCode)));
      envoiLent.once('error', echec).write(fichier.subarray(0, 1));
    });
    const requeteRecue = await reception;
    assert.equal(requeteRecue.complete, false);
    t.mock.timers.tick(85_000);
    assert.equal(requeteRecue.destroyed, false);
    envoiLent.end(fichier.subarray(1));
    assert.equal(await terminerEnvoi, 200);
  } finally {
    t.mock.timers.reset();
  }
});

test('la vraie route qualifie chaque mesure et archive les valeurs après déconnexion', () => {
  const brut = { etat: 'disponible', mqtt: 'mqtt_connecte', machine: {
    buse_c: { valeur: 22, source: 'cloud_http', horodatage: '2026-11-30T12:00:01.000Z' },
    plateau_c: { valeur: 20, source: 'cloud_http', horodatage: '2026-11-30T12:00:00.000Z' },
  }, ace: { etat: 'ace_identifie', boitiers: [{ modele: 'ACE 2 Pro', emplacements: [{ numero: 1, mesures: {
    matiere: { valeur: 'PLA', source: 'cloud_http', horodatage: '2026-11-30T12:00:00.000Z' },
    quantite_pct: { valeur: 0, source: 'cloud_mqtt', horodatage: '2026-11-30T12:05:00.000Z' },
  } }], mesures: {
    humidite_pct: { valeur: 0, source: 'cloud_mqtt', horodatage: '2026-11-30T12:05:00.000Z' },
  } }] } };
  const maintenant = Date.parse('2026-11-30T12:05:00.000Z');
  const etat = qualifierEtat(brut, maintenant);
  assert.equal(etat.machine.buse_c.fraicheur, 'fraiche');
  assert.equal(etat.machine.plateau_c.fraicheur, 'ancienne');
  assert.equal(etat.ace.boitiers[0].mesures.humidite_pct.valeur, 0);
  const bobine = etat.ace.boitiers[0].emplacements[0].mesures;
  assert.equal(bobine.matiere.fraicheur, 'ancienne');
  assert.equal(bobine.quantite_pct.fraicheur, 'fraiche');
  assert.equal(qualifierEtat({ ...brut, mqtt: 'mqtt_refuse' }, maintenant)
    .ace.boitiers[0].mesures.humidite_pct.fraicheur, 'archive');
  assert.equal(qualifierEtat({ ...brut, etat: 'session_refusee' }, maintenant)
    .machine.buse_c.fraicheur, 'archive');
});

test('les certificats sont installés une fois, puis le lecteur est relancé seul', async t => {
  const labo = await mkdtemp('/tmp/nx-certificats-');
  t.after(() => rm(labo, { recursive: true, force: true }));
  const lanceur = join(labo, 'lanceur'), moteur = join(labo, 'moteur.cjs');
  const evenements = join(labo, 'evenements');
  const validation = join(labo, 'amont-disponible');
  const finirTelechargement = join(labo, 'finir-le-telechargement');
  await writeFile(lanceur, `#!/bin/sh\nexec "${process.execPath}" "${moteur}" "$@"\n`, { mode: 0o700 });
  await writeFile(moteur, `
    const { appendFileSync, existsSync, statSync, writeFileSync } = require('node:fs');
    const { createHash } = require('node:crypto');
    const { join } = require('node:path');
    const journal = event => appendFileSync(${JSON.stringify(evenements)}, event + '\\n');
    if (process.argv[3].endsWith('preparer-materiel-client.py')) {
      if (!process.argv.includes('--vers-coffre')) process.exit(2);
      journal('installation');
      if (!existsSync(${JSON.stringify(validation)})) process.exit(1);
      const emballer = texte => ({ base64: Buffer.from(texte).toString('base64'),
        sha256: createHash('sha256').update(texte).digest('hex') });
      setTimeout(() => {
        writeFileSync(3, JSON.stringify({ v: 1, installeeLe: null, profil: emballer('{"app_secret":"profil-fictif-atelier"}'),
          mqtt: Object.fromEntries(['ca', 'certificat', 'cle'].map(cle => [cle, emballer('octets-mqtt-fictifs-' + cle)])) }));
      }, 400);
    } else {
      const mqtt = process.env.ANYCUBIC_MQTT_DIR;
      const chemin = join(mqtt, 'anycubic_mqqt_tls_client.key');
      const installe = existsSync(chemin);
      if (installe && ((statSync(mqtt).mode & 0o777) !== 0o700 ||
          (statSync(chemin).mode & 0o777) !== 0o600 || !existsSync(process.env.ANYCUBIC_CLIENT_FILE) ||
          Object.hasOwn(process.env, 'ANYCUBIC_APP_SECRET'))) process.exit(3);
      journal(installe ? 'lecteur avec certificats' : 'lecteur sans certificats');
      process.on('SIGTERM', () => { journal('arrêt'); process.exit(0); });
      require('node:http').createServer((req, res) => {
        if (req.url === '/historique/originaux/telechargement?ref=' + 'a'.repeat(32) + '&original=' + 'b'.repeat(64)) {
          res.writeHead(200, {
            'Content-Type': 'application/octet-stream', 'Content-Length': 3,
            'Content-Disposition': ['attachment; filename="original"', "filename*=UTF-8''Cube.gcode"].join('; '),
          });
          res.write('G');
          const attente = setInterval(() => {
            if (existsSync(${JSON.stringify(finirTelechargement)})) res.end('28');
          }, 10);
          res.once('close', () => clearInterval(attente));
          return;
        }
        if (installe && req.url === '/etat') journal('lecture avec certificats');
        res.end(JSON.stringify({ etat: 'disponible',
          mqtt: installe ? 'mqtt_connexion' : 'mqtt_certificats_absents',
          machine: {}, ace: { boitiers: [] } }));
      }).listen(process.argv[4]);
    }
  `);
  const { admin, publique, headers, csrf, dossierDonnees } = await demarrer(t, {
    python: lanceur,
    async initialiser(dossier) {
      const historique = join(dossier, 'atelier3d/private/vendor/mqtt');
      await mkdir(historique, { recursive: true, mode: 0o700 });
      await writeFile(join(historique, 'anycubic_mqqt_tls_ca.crt'), 'ancien-ca-fictif', { mode: 0o600 });
    },
  });
  const url = admin + route + 'certificats';
  const installer = () => fetch(url, { method: 'POST', headers: { ...headers, Origin: admin, 'X-CSRF': csrf } });
  const outil = fileURLToPath(new URL('../../../outils/atelier3d-certificats.mjs', import.meta.url));
  const installerLocalement = () => promisify(execFile)(process.execPath, [outil, '--installer'], {
    env: { ...process.env, DATA_DIR: dossierDonnees }, timeout: 5000,
  });
  const statut = () => fetch(url, { headers }).then(r => r.json());
  const lire = () => fetch(admin + route + 'etat', { headers }).then(r => r.json());
  assert.equal((await fetch(url)).status, 401);
  assert.equal((await fetch(publique + route + 'certificats', { headers })).status, 404);
  assert.equal((await fetch(url + '?source=https://exemple.invalid', {
    method: 'POST', headers: { ...headers, Origin: admin, 'X-CSRF': csrf },
  })).status, 400);
  assert.equal((await fetch(url, {
    method: 'POST', headers: { ...headers, Origin: admin, 'X-CSRF': csrf, 'Content-Type': 'application/json' },
    body: JSON.stringify({ source: 'https://exemple.invalid', chemin: '/externe' }),
  })).status, 400);
  assert.equal((await fetch(admin + '/health')).status, 200);
  assert.deepEqual(await statut(), { installee_le: null, en_cours: false, etat: 'a_reinstaller' });
  assert.equal((await lire()).mqtt, 'mqtt_certificats_absents');
  const fichier = await fetch(admin + route + 'historique/originaux/telechargement?ref=' + 'a'.repeat(32) +
    '&original=' + 'b'.repeat(64), { headers });
  assert.equal(fichier.status, 200);
  assert.equal((await installer()).status, 409);
  await assert.rejects(installerLocalement(), {
    code: 1, stderr: 'Installation indisponible pendant une autre opération ou avec des fichiers montés.\n',
  });
  await writeFile(finirTelechargement, '');
  assert.equal(await fichier.text(), 'G28');
  const echec = await installer();
  assert.equal(echec.status, 503);
  assert.deepEqual(await echec.json(), { erreur: 'Installation des certificats indisponible.' });
  assert.equal(await readFile(evenements, 'utf8'), 'lecteur sans certificats\ninstallation\n');

  await writeFile(validation, '');
  const fichierConserve = join(dossierDonnees, 'atelier3d/private/vendor/mqtt/anycubic_mqqt_tls_ca.crt');
  const premier = installer();
  let enCours = false;
  for (let i = 0; i < 30 && !enCours; i++) {
    enCours = (await statut()).en_cours;
    if (!enCours) await new Promise(ok => setTimeout(ok, 10));
  }
  assert.equal(enCours, true);
  assert.equal((await installer()).status, 409);
  const resultat = await premier;
  assert.equal(resultat.status, 200);
  assert.equal(resultat.headers.get('Cache-Control'), 'private, no-store');
  const installe = await resultat.json();
  assert.equal(await readFile(fichierConserve, 'utf8'), 'ancien-ca-fictif');
  assert.deepEqual(Object.keys(installe), ['installee_le']);
  assert.ok(Number.isFinite(Date.parse(installe.installee_le)));
  assert.deepEqual(await statut(), { ...installe, en_cours: false });
  const disque = await readFile(join(dossierDonnees, 'coffre.json'), 'utf8');
  assert.match(disque, /"tag"/);
  assert.doesNotMatch(disque, /profil-fictif-atelier|octets-mqtt-fictifs/);
  await assert.rejects(readFile(join(dossierDonnees, 'atelier3d/private/vendor/client.json')), { code: 'ENOENT' });

  assert.equal((await lire()).mqtt, 'mqtt_connexion');
  assert.match(await readFile(evenements, 'utf8'),
    /^lecteur sans certificats\ninstallation\ninstallation\narrêt\nlecteur avec certificats\nlecture avec certificats\n/);
  const rapport = await installerLocalement();
  assert.equal(rapport.stderr, '');
  assert.equal(rapport.stdout.trim(), 'Matériel MQTT vérifié et rangé dans le coffre.');
  assert.doesNotMatch(await readFile(evenements, 'utf8'), /profil-fictif-atelier|octets-mqtt-fictifs/);
});

test('un téléchargement en cours ne remplace pas le matériel restauré entre-temps', async t => {
  const labo = await mkdtemp('/tmp/nx-restauration-mqtt-');
  t.after(() => rm(labo, { recursive: true, force: true }));
  const lanceur = join(labo, 'lanceur'), moteur = join(labo, 'moteur.cjs');
  const validation = join(labo, 'fin-telechargement');
  const telecharge = {
    ...materielMqttFictif,
    profil: emballerMateriel(Buffer.from(JSON.stringify({ app_secret: 'profil-fictif-telecharge' }))),
  };
  await writeFile(lanceur, `#!/bin/sh\nexec "${process.execPath}" "${moteur}" "$@"\n`, { mode: 0o700 });
  await writeFile(moteur, `
    if (!process.argv.includes('--vers-coffre')) process.exit(1);
    const { existsSync, writeFileSync } = require('node:fs');
    const attente = setInterval(() => {
      if (!existsSync(${JSON.stringify(validation)})) return;
      writeFileSync(3, ${JSON.stringify(JSON.stringify(telecharge))});
      clearInterval(attente);
      clearTimeout(expiration);
    }, 10);
    const expiration = setTimeout(() => process.exit(1), 8000);
  `, { mode: 0o600 });
  const journal = [];
  const { admin, dossierDonnees } = await demarrer(t, {
    python: lanceur, env: { EXIGER_2FA: '0' }, journal: ligne => journal.push(ligne),
  });
  const post = (chemin, corps, headers = {}) => fetch(admin + '/admin/api/' + chemin, {
    method: 'POST', headers: { origin: admin, ...headers, ...(corps && { 'content-type': 'application/json' }) },
    body: corps ? JSON.stringify(corps) : undefined,
  });
  const utilisateur = 'test-mqtt-restauration', motDePasse = 'Mot de passe fictif administratif MQTT';
  const code = /: ([A-Z0-9]{4}-[A-Z0-9]{4})/.exec(journal.join('\n'))?.[1];
  assert.equal((await post('installer', { code, utilisateur, motDePasse, confirmationMotDePasse: motDePasse })).status, 200);
  const connexion = await post('connexion', { utilisateur, motDePasse });
  assert.equal(connexion.status, 200);
  const session = { cookie: connexion.headers.get('set-cookie').split(';')[0], 'x-csrf': (await connexion.json()).csrf };
  const source = creerCoffre({ dossier: join(labo, 'source'), env: {} });
  source.materielAtelier3d.ecrire(materielMqttFictif);
  const phrase = 'Phrase fictive pour la restauration concurrente';
  const { archive } = await creerPortabiliteCoffre(source, {}).exporter(phrase);
  const corps = { archive, phrase, motDePasse };
  const avant = await post('prive/coffre/apercu', corps, session);
  assert.equal(avant.status, 200);
  const { empreinte } = await avant.json();
  const installation = post('prive/atelier3d/certificats', null, session);
  try {
    let enCours = false;
    for (let essai = 0; essai < 50 && !enCours; essai++) {
      const statut = await fetch(admin + route + 'certificats', { headers: session });
      enCours = (await statut.json()).en_cours;
      if (!enCours) await new Promise(ok => setTimeout(ok, 10));
    }
    assert.equal(enCours, true);
    assert.equal((await post('prive/coffre/importer', { ...corps, empreinte }, session)).status, 200);
  } finally { await writeFile(validation, '', { mode: 0o600 }); }
  const resultat = await installation;
  const restaure = creerCoffre({ dossier: dossierDonnees, env: {}, lectureStricte: true }).materielAtelier3d.relire();
  assert.equal(restaure.profil.sha256, materielMqttFictif.profil.sha256);
  assert.equal(resultat.status, 409);
});

test('le canal MQTT suit l’activation et la désactivation de l’Atelier à chaud', async t => {
  const { admin, headers, csrf, dossierDonnees } = await demarrer(t, {
    initialiser: dossier => writeFile(join(dossier, 'modules-catalogue.json'),
      JSON.stringify({ version: 1, rev: 1, installes: [], desactives: ['atelier3d'] })),
  });
  const chemin = socketInstallation(dossierDonnees);
  const changer = action => fetch(admin + '/admin/api/prive/catalogue-apps/atelier3d/' + action, {
    method: 'POST', headers: { ...headers, Origin: admin, 'X-CSRF': csrf, 'Content-Type': 'application/json' }, body: '{}',
  });
  await assert.rejects(lstat(chemin), { code: 'ENOENT' });
  const actif = await changer('activer');
  assert.equal(actif.status, 200);
  assert.equal((await actif.json()).app.statut, 'active');
  assert.equal((await lstat(chemin)).isSocket(), true);
  assert.equal((await changer('desactiver')).status, 200);
  await assert.rejects(lstat(chemin), { code: 'ENOENT' });
  assert.equal((await changer('activer')).status, 200);
  assert.equal((await lstat(chemin)).isSocket(), true);
});

test('le Journal signale les droits trop ouverts et le profil historique est repris au démarrage suivant', async t => {
  const profil = JSON.stringify({ app_secret: 'profil-totalement-fictif' });
  const dossier = await mkdtemp(join(tmpdir(), 'atelier-diagnostic-mqtt-'));
  t.after(() => rm(dossier, { recursive: true, force: true }));
  const atelier = join(dossier, 'atelier3d');
  const historique = join(atelier, 'private/vendor/client.json');
  await mkdir(join(atelier, 'private/vendor'), { recursive: true, mode: 0o700 });
  await writeFile(historique, profil, { mode: 0o600 });
  for (const mode of [0o775, 0o700]) {
    await t.test(mode.toString(8), async t => {
      await chmod(atelier, mode);
      const logs = [];
      const { admin, publique, headers } = await demarrer(t, { dossier, journal: ligne => logs.push(ligne) });
      assert.equal((await fetch(admin + '/health')).status, 200);
      const statut = await fetch(admin + route + 'certificats', { headers });
      assert.equal(statut.status, 200);
      assert.equal(statut.headers.get('Cache-Control'), 'private, no-store');
      const journal = '/admin/api/prive/journal-connexions';
      assert.equal((await fetch(publique + journal, { headers })).status, 404);
      assert.equal((await fetch(admin + journal)).status, 401);
      const vueJournal = await fetch(admin + journal, { headers });
      assert.equal(vueJournal.status, 200);
      const diagnostics = (await vueJournal.json()).diagnostics;
      const coffre = creerCoffre({ dossier, env: {}, lectureStricte: true }).materielAtelier3d;
      const avertissements = logs.filter(ligne => ligne.startsWith('[atelier3d]'));
      if (mode === 0o775) {
        assert.deepEqual(await statut.json(), { installee_le: null, en_cours: false, etat: 'a_reinstaller', cause: 'droits_dossier' });
        assert.deepEqual(diagnostics, { atelier3d: 'droits_dossier' });
        assert.deepEqual(avertissements, ['[atelier3d] Droits du dossier trop ouverts. Matériel MQTT historique non repris.']);
        assert.equal(await readFile(historique, 'utf8'), profil);
        assert.equal((await lstat(historique)).mode & 0o777, 0o600);
        assert.equal(coffre.relire(), null);
      } else {
        assert.deepEqual(await statut.json(), { installee_le: null, en_cours: false });
        assert.equal(diagnostics, undefined);
        assert.deepEqual(avertissements, []);
        const repris = coffre.relire();
        assert.equal(repris.mqtt, null);
        assert.equal(Buffer.from(repris.profil.base64, 'base64').toString('utf8'), profil);
        await assert.rejects(lstat(historique), { code: 'ENOENT' });
      }
    });
  }
});

test('les montages MQTT configurés se consultent et restent hors de l’installation web', async t => {
  const mqtt = await mkdtemp(join(tmpdir(), 'nx-certificats-montes-'));
  t.after(() => rm(mqtt, { recursive: true, force: true }));
  for (const nom of ['ca.crt', 'client.crt', 'client.key']) {
    await writeFile(join(mqtt, 'anycubic_mqqt_tls_' + nom), 'donnee-fictive');
  }
  const profil = join(mqtt, 'client.json');
  await writeFile(profil, JSON.stringify({ app_secret: 'profil-fictif-monte' }), { mode: 0o600 });
  for (const clientMonte of [false, true]) {
    await t.test(clientMonte ? 'deux montages externes' : 'profil encore géré', async t => {
      const { admin, headers, csrf } = await demarrer(t, {
        env: { ANYCUBIC_MQTT_DIR: mqtt, ...(clientMonte && { ANYCUBIC_CLIENT_FILE: profil }) },
        async initialiser(dossier) {
          const atelier = join(dossier, 'atelier3d');
          await mkdir(atelier);
          await chmod(atelier, 0o775);
          if (!clientMonte) {
            const vendor = join(atelier, 'private/vendor');
            await mkdir(vendor, { recursive: true, mode: 0o700 });
            await cp(profil, join(vendor, 'client.json'));
          }
        },
      });
      const url = admin + route + 'certificats';
      const etat = await fetch(url, { headers }).then(r => r.json());
      assert.ok(Number.isFinite(Date.parse(etat.installee_le)));
      const journal = await fetch(admin + '/admin/api/prive/journal-connexions', { headers }).then(r => r.json());
      assert.deepEqual(journal.diagnostics, clientMonte ? undefined : { atelier3d: 'droits_dossier' });
      assert.equal((await fetch(url, {
        method: 'POST', headers: { ...headers, Origin: admin, 'X-CSRF': csrf },
      })).status, 409);
    });
  }
  assert.equal(await readFile(join(mqtt, 'anycubic_mqqt_tls_client.key'), 'utf8'), 'donnee-fictive');
});

test('la file d’attente est privée, ses écritures et son prévol exigent le mode commandes', async t => {
  const imprimante = 'a'.repeat(32);
  const reference = 'b'.repeat(32);
  const lecture = route + 'file-attente?imprimante=' + imprimante;
  const modification = route + 'file-attente/modifier';
  const preparation = route + 'commandes/lancer-file-attente/preparer';
  for (const actif of [false, true]) {
    const { admin, publique, headers, csrf } = await demarrer(t, {
      env: { AUTH_DESACTIVEE: '1', ...(actif && { ATELIER3D_COMMANDES: '1' }) },
    });
    const action = { action: 'ajouter', imprimante, reference };
    const post = (base, chemin, enTetes, corps) => fetch(base + chemin, {
      method: 'POST', headers: { ...enTetes, 'Content-Type': 'application/json' }, body: JSON.stringify(corps),
    });
    const autorise = { ...headers, Origin: admin, 'X-CSRF': csrf };
    assert.equal((await fetch(publique + lecture, { headers })).status, 404);
    assert.equal((await fetch(admin + lecture)).status, 401);
    assert.equal((await fetch(admin + lecture + '&chemin=inattendu', { headers })).status, 400);
    assert.equal((await post(admin, modification, headers, action)).status, 403);
    assert.equal((await post(admin, modification, { ...autorise, Origin: publique }, action)).status, 403);
    if (actif) {
      for (const corps of [{ ...action, fichier: 'cube.gcode' }, { ...action, action: 'lancer' }, { ...action, reference: '../cube.gcode' }]) {
        assert.equal((await post(admin, modification, autorise, corps)).status, 400);
      }
      assert.equal((await post(admin, preparation, autorise, { reference, fichier: 'cube.gcode' })).status, 400);
    } else {
      assert.equal((await post(admin, modification, autorise, action)).status, 403);
      assert.equal((await post(admin, preparation, autorise, { reference })).status, 403);
    }
  }
});

test('les commandes sont privées, protégées et désactivées par défaut', async t => {
  const { publique, admin, headers, csrf } = await demarrer(t, { env: { AUTH_DESACTIVEE: '1' } });
  const preparer = route + 'commandes/pause/preparer';
  const envoyer = (base, chemin, enTetes = {}) => fetch(base + chemin, {
    method: 'POST', headers: enTetes,
  });
  const autorise = { ...headers, Origin: admin, 'X-CSRF': csrf };
  assert.equal((await envoyer(publique, preparer, autorise)).status, 405);
  assert.equal((await fetch(publique + route + 'commandes/journal', { headers })).status, 404);
  assert.equal((await envoyer(admin, preparer)).status, 401);
  assert.equal((await envoyer(admin, preparer, headers)).status, 403);
  assert.equal((await envoyer(admin, preparer, { ...autorise, Origin: publique })).status, 403);
  assert.equal((await envoyer(admin, preparer, { ...autorise, 'X-CSRF': 'fictif' })).status, 403);
  assert.equal((await envoyer(admin, preparer, autorise)).status, 403);
  assert.equal((await envoyer(admin, route + 'commandes/confirmer', autorise)).status, 403);
  assert.equal((await envoyer(admin, route + 'commandes/lancer/preparer', autorise)).status, 403);
  assert.equal((await envoyer(admin, route + 'commandes/lancer/preparer')).status, 401);
  assert.equal((await envoyer(admin, route + 'commandes/factice/preparer', autorise)).status, 404);
  for (const action of ['secher', 'arreter-sechage', 'charger', 'decharger', 'activer-relais', 'desactiver-relais', 'modifier-bobine',
    'chauffer', 'ventiler', 'eclairer', 'regler-vitesse', 'lancer-interne', 'lancer-usb', 'reimprimer']) {
    const sechage = route + 'commandes/' + action + '/preparer';
    assert.equal((await envoyer(publique, sechage, autorise)).status, 405);
    assert.equal((await envoyer(admin, sechage)).status, 401);
    assert.equal((await envoyer(admin, sechage, headers)).status, 403);
    assert.equal((await envoyer(admin, sechage, autorise)).status, 403);
  }
  const lecture = await fetch(admin + route + 'commandes/journal', { headers });
  assert.equal(lecture.status, 200);
  assert.deepEqual(await lecture.json(), { actives: false, journal: [] });
});

test('la passerelle rejette les paramètres et le corps hors contrat avant tout accès au lecteur', async t => {
  const { admin, headers, csrf } = await demarrer(t, { env: { ATELIER3D_COMMANDES: '1' } });
  const autorise = { ...headers, Origin: admin, 'X-CSRF': csrf, 'Content-Type': 'application/json' };
  const preparer = route + 'commandes/pause/preparer';
  const confirmer = route + 'commandes/confirmer';
  for (const choix of [{ emplacement: 1, profil: 'libre' }, { emplacement: 5, profil: 'pla-blanc' },
    { emplacement: 1, profil: 'pla-blanc', couleur: '#FFFFFF' }]) {
    assert.equal((await fetch(admin + route + 'commandes/modifier-bobine/preparer', {
      method: 'POST', headers: autorise, body: JSON.stringify(choix),
    })).status, 400);
  }
  assert.equal((await fetch(admin + preparer + '?imprimante=fictive', {
    method: 'POST', headers: autorise,
  })).status, 400);
  assert.equal((await fetch(admin + preparer, {
    method: 'POST', headers: autorise, body: '{}',
  })).status, 400);
  for (const corps of [{ jeton: 'incorrect' }, { jeton: 'a'.repeat(32), commande: 'fictive' }]) {
    assert.equal((await fetch(admin + confirmer, {
      method: 'POST', headers: autorise, body: JSON.stringify(corps),
    })).status, 400);
  }
  for (const action of ['secher', 'arreter-sechage', 'charger', 'decharger', 'activer-relais', 'desactiver-relais']) {
    assert.equal((await fetch(admin + route + 'commandes/' + action + '/preparer', {
      method: 'POST', headers: autorise, body: JSON.stringify({ temperature: 90, duree: 9999, boitier: 2 }),
    })).status, 400);
  }
  for (const emplacement of ['2', true, 0, 5]) {
    assert.equal((await fetch(admin + route + 'commandes/charger/preparer', {
      method: 'POST', headers: autorise, body: JSON.stringify({ emplacement }),
    })).status, 400);
  }
  for (const reference of [null, {}, { cible: 'buse' }, { cible: 'autre', valeur: 220 }, { cible: 'buse', valeur: 321 },
    { cible: 'plateau', valeur: 121 }, { cible: 'buse', valeur: 220.5 }, { cible: 'buse', valeur: '220' },
    { cible: 'buse', valeur: 220, extra: 1 }]) {
    assert.equal((await fetch(admin + route + 'commandes/chauffer/preparer', {
      method: 'POST', headers: autorise, body: JSON.stringify({ reference }),
    })).status, 400);
  }
  assert.equal((await fetch(admin + route + 'commandes/chauffer/preparer', {
    method: 'POST', headers: autorise, body: JSON.stringify({ cible: 'buse', valeur: 220 }),
  })).status, 400);
  for (const reference of [{ cible: 'buse', valeur: 40 }, { cible: 'piece', valeur: 101 }, { cible: 'piece', valeur: '40' }]) {
    assert.equal((await fetch(admin + route + 'commandes/ventiler/preparer', {
      method: 'POST', headers: autorise, body: JSON.stringify({ reference }),
    })).status, 400);
  }
  for (const reference of [{ cible: 'mode', valeur: 100 }, { cible: 'mode', valeur: -1 }, { cible: 'lumiere', valeur: 1 }]) {
    assert.equal((await fetch(admin + route + 'commandes/regler-vitesse/preparer', {
      method: 'POST', headers: autorise, body: JSON.stringify({ reference }),
    })).status, 400);
  }
  for (const reference of [{ cible: 'piece', valeur: 1 }, { cible: 'lumiere', valeur: 2 }, { cible: 'lumiere', valeur: false }]) {
    assert.equal((await fetch(admin + route + 'commandes/eclairer/preparer', {
      method: 'POST', headers: autorise, body: JSON.stringify({ reference }),
    })).status, 400);
  }
  assert.equal((await fetch(admin + route + 'commandes/decharger/preparer', {
    method: 'POST', headers: autorise, body: JSON.stringify({ emplacement: 2 }),
  })).status, 400);
  for (const corps of [{ reference: '/faux.gcode' }, { reference: 'a'.repeat(32), slot: 1 }]) {
    assert.equal((await fetch(admin + route + 'commandes/lancer/preparer', {
      method: 'POST', headers: autorise, body: JSON.stringify(corps),
    })).status, 400);
  }
});

test('la bibliothèque Cloud est privée et refuse les filtres hors contrat avant le lecteur', async t => {
  const { publique, admin, headers } = await demarrer(t, { env: { AUTH_DESACTIVEE: '1' } });
  const adresse = route + 'fichiers-cloud';
  assert.equal((await fetch(publique + adresse + '?page=1&dossier=racine', { headers })).status, 404);
  assert.equal((await fetch(admin + adresse + '?page=1&dossier=racine')).status, 401);
  for (const query of ['page=0&dossier=racine', 'page=1&dossier=%2F',
    'page=1&dossier=racine&orig=https%3A%2F%2Fexemple.invalid', 'page=1&page=2', 'dossier=racine']) {
    assert.equal((await fetch(admin + adresse + '?' + query, { headers })).status, 400);
  }
  assert.equal((await fetch(admin + adresse + '?page=1&dossier=racine', { headers })).status, 503);
});

test('la gestion des fichiers exige l’activation, une session réelle et le CSRF', async t => {
  const { publique, admin, headers, csrf } = await demarrer(t, { env: { AUTH_DESACTIVEE: '1' } });
  const chemin = route + 'fichiers-cloud/gestion/preparer';
  const choix = { action: 'supprimer', reference: 'a'.repeat(32) };
  const envoyer = (origine, entetes, corps = choix) => fetch(origine + chemin, {
    method: 'POST', headers: { 'Content-Type': 'application/json', ...entetes }, body: JSON.stringify(corps),
  });
  assert.equal((await envoyer(publique, headers)).status, 405);
  assert.equal((await envoyer(admin, {})).status, 401);
  assert.equal((await envoyer(admin, { ...headers, Origin: admin })).status, 403);
  assert.equal((await envoyer(admin, { ...headers, Origin: admin, 'X-CSRF': csrf })).status, 403);
  const active = await demarrer(t, { env: { ATELIER3D_COMMANDES: '1' } });
  const autorise = { ...active.headers, Origin: active.admin, 'X-CSRF': active.csrf };
  assert.equal((await envoyer(active.admin, autorise, { ...choix, url: 'https://exemple.invalid/a' })).status, 400);
  assert.equal((await envoyer(active.admin, autorise, { ...choix, reference: '/faux.gcode' })).status, 400);
  const lot = { action: 'supprimer', references: ['a'.repeat(32), 'b'.repeat(32)] };
  assert.equal((await envoyer(publique, headers, lot)).status, 405);
  assert.equal((await envoyer(admin, { ...headers, Origin: admin, 'X-CSRF': csrf }, lot)).status, 403);
  assert.equal((await envoyer(active.admin, { ...autorise, Origin: 'https://exemple.invalid' }, lot)).status, 403);
  for (const corps of [ { ...lot, reference: choix.reference }, { ...lot, references: ['a'.repeat(32), 'a'.repeat(32)] },
    { ...lot, references: ['a', 'b', 'c', 'd', 'e'].map(c => c.repeat(32)) }, { ...lot, action: 'renommer', nom: 'Autre' },
    { ...lot, action: 'deplacer', destination: '/Dossier' } ]) {
    assert.equal((await envoyer(active.admin, autorise, corps)).status, 400);
  }
});

test('la gestion groupée relaie les références privées et projette le résultat partiel', async t => {
  const temporaire = await mkdtemp('/tmp/atelier-gestion-groupee-');
  t.after(() => rm(temporaire, { recursive: true, force: true }));
  const moteur = join(temporaire, 'moteur.cjs'), lanceur = join(temporaire, 'lanceur');
  await writeFile(moteur, `
    const assert = require('node:assert/strict');
    require('node:http').createServer(async (req, res) => {
      if (req.url === '/etat') return res.end('{}');
      let recu = '';
      for await (const bloc of req) recu += bloc;
      const { session, ...corps } = JSON.parse(recu);
      assert.match(session, /^[a-f0-9]{64}$/);
      assert.equal(req.headers.cookie, undefined);
      assert.equal(req.headers['x-csrf'], undefined);
      if (req.url === '/fichiers-cloud/gestion/preparer') {
        assert.deepEqual(corps, { action: 'deplacer', references: ['a'.repeat(32), 'b'.repeat(32)], destination: 'c'.repeat(32) });
        return res.end(JSON.stringify({ jeton: 'd'.repeat(32), fichiers: ['Un.gcode', 'Deux.gcode'],
          destination: 'Racine › Archives', interne: 314 }));
      }
      assert.equal(req.url, '/fichiers-cloud/gestion/confirmer');
      assert.deepEqual(corps, { jeton: 'd'.repeat(32) });
      res.end(JSON.stringify({ etat: 'lot', resultats: ['acceptee', 'incertaine'], interne: 314 }));
    }).listen(process.argv[2]);
  `);
  await writeFile(lanceur, `#!/bin/sh\nexec "${process.execPath}" "${moteur}" "$3"\n`, { mode: 0o700 });
  const { admin, headers, csrf } = await demarrer(t, { python: lanceur, env: { ATELIER3D_COMMANDES: '1' } });
  const envoyer = (action, corps) => fetch(admin + route + 'fichiers-cloud/gestion/' + action, {
    method: 'POST', headers: { ...headers, Origin: admin, 'X-CSRF': csrf, 'Content-Type': 'application/json' },
    body: JSON.stringify(corps),
  });
  const plan = await envoyer('preparer', { action: 'deplacer', references: ['a'.repeat(32), 'b'.repeat(32)], destination: 'c'.repeat(32) });
  assert.equal(plan.status, 200);
  assert.deepEqual(await plan.json(), { jeton: 'd'.repeat(32), action: 'deplacer',
    fichiers: ['Un.gcode', 'Deux.gcode'], destination: 'Racine › Archives' });
  const resultat = await envoyer('confirmer', { jeton: 'd'.repeat(32) });
  assert.equal(resultat.status, 200);
  assert.deepEqual(await resultat.json(), { etat: 'lot', resultats: ['acceptee', 'incertaine'] });
});

test('la boîte de notifications est privée, et ses écritures exigent l’activation, la session et le CSRF (#227)', async t => {
  const { publique, admin, headers, csrf } = await demarrer(t, { env: { AUTH_DESACTIVEE: '1' } });
  const lecture = route + 'notifications?page=1&imprimante=' + 'a'.repeat(32);
  assert.equal((await fetch(publique + lecture)).status, 404);
  assert.equal((await fetch(publique + lecture, { headers })).status, 404);
  assert.equal((await fetch(admin + lecture)).status, 401);
  for (const query of ['page=0&imprimante=' + 'a'.repeat(32), 'page=251&imprimante=' + 'a'.repeat(32), 'page=1',
    'page=1&imprimante=' + 'a'.repeat(32) + '&source=historique', 'page=1&imprimante=AA']) {
    assert.equal((await fetch(admin + route + 'notifications?' + query, { headers })).status, 400, query);
  }
  const envoyer = (origine, action, entetes, corps) => fetch(origine + route + 'notifications/' + action, {
    method: 'POST', headers: { 'Content-Type': 'application/json', ...entetes }, body: JSON.stringify(corps),
  });
  const cles = { cles: ['a'.repeat(32)] };
  for (const action of ['lire', 'effacer/preparer', 'effacer']) {
    assert.equal((await envoyer(publique, action, headers, cles)).status, 405);
    assert.equal((await envoyer(admin, action, {}, cles)).status, 401);
    assert.equal((await envoyer(admin, action, { ...headers, Origin: admin })).status, 403);
    assert.equal((await envoyer(admin, action, { ...headers, Origin: admin, 'X-CSRF': csrf }, cles)).status, 403,
      'commandes coupées par défaut');
  }
  const active = await demarrer(t, { env: { ATELIER3D_COMMANDES: '1' } });
  const autorise = { ...active.headers, Origin: active.admin, 'X-CSRF': active.csrf };
  assert.equal((await envoyer(active.admin, 'lire', { ...autorise, Origin: 'https://exemple.invalid' }, cles)).status, 403);
  assert.equal((await envoyer(active.admin, 'lire', { ...autorise, 'X-CSRF': 'fictif' }, cles)).status, 403);
  for (const corps of [{}, { cles: [] }, { cles: ['a'.repeat(32), 'a'.repeat(32)] }, { cles: ['A'.repeat(32)] },
    { cles: Array.from({ length: 101 }, (_, i) => i.toString(16).padStart(32, '0')) }, { ...cles, tout: true },
    { ...cles, session: 'b'.repeat(64) }]) {
    assert.equal((await envoyer(active.admin, 'lire', autorise, corps)).status, 400, JSON.stringify(corps).slice(0, 60));
    assert.equal((await envoyer(active.admin, 'effacer/preparer', autorise, corps)).status, 400);
  }
  for (const corps of [{ jeton: 'd'.repeat(32) }, { jeton: 'd'.repeat(32), saisie: 'effacer' },
    { jeton: 'x', saisie: 'EFFACER' }, { jeton: 'd'.repeat(32), saisie: 'EFFACER', cles: cles.cles }]) {
    assert.equal((await envoyer(active.admin, 'effacer', autorise, corps)).status, 400);
  }
});

test('la boîte de notifications relaie la session côté serveur et projette des états fermés (#227)', async t => {
  const programmer = globalThis.setTimeout;
  let releverCentre;
  t.mock.method(globalThis, 'setTimeout', (rappel, delai, ...args) => {
    if (delai === 60_000 && rappel.name === 'releverNotificationsAtelier') {
      releverCentre = rappel;
      return programmer(() => {}, delai);
    }
    return programmer(rappel, delai, ...args);
  });
  const temporaire = await mkdtemp('/tmp/atelier-notifications-');
  t.after(() => rm(temporaire, { recursive: true, force: true }));
  const moteur = join(temporaire, 'moteur.cjs'), lanceur = join(temporaire, 'lanceur');
  await writeFile(moteur, `
    const assert = require('node:assert/strict');
    let lectures = 0;
    require('node:http').createServer(async (req, res) => {
      if (req.url === '/etat') return res.end('{}');
      if (req.url === '/notifications-centre') {
        assert.equal(req.method, 'GET');
        return res.end(JSON.stringify([{ cle: 'a'.repeat(64), resultat: 'terminee',
          date: new Date(Date.now() - 1000).toISOString() }]));
      }
      if (req.method === 'GET') {
        assert.equal(req.url, '/notifications?page=2&imprimante=' + 'a'.repeat(32));
        return res.end(JSON.stringify({ etat: 'disponible', source: 'slicer', page: 2, notifications: [], non_lus: 0, suite: false }));
      }
      let recu = '';
      for await (const bloc of req) recu += bloc;
      const { session, ...corps } = JSON.parse(recu);
      assert.match(session, /^[a-f0-9]{64}$/);
      assert.equal(req.headers.cookie, undefined);
      if (req.url === '/notifications/effacer/preparer') {
        assert.deepEqual(corps, { cles: ['b'.repeat(32), 'c'.repeat(32)] });
        return res.end(JSON.stringify({ jeton: 'd'.repeat(32), nombre: 2, interne: [901, 902] }));
      }
      if (req.url === '/notifications/effacer') {
        assert.deepEqual(corps, { jeton: 'd'.repeat(32), saisie: 'EFFACER' });
        return res.end(JSON.stringify({ etat: 'acceptee', interne: 314 }));
      }
      assert.equal(req.url, '/notifications/lire');
      lectures++;
      res.end(JSON.stringify({ etat: lectures === 1 ? 'partielle' : 'inventee' }));
    }).listen(process.argv[2]);
  `);
  await writeFile(lanceur, `#!/bin/sh\nexec "${process.execPath}" "${moteur}" "$3"\n`, { mode: 0o700 });
  const { admin, publique, headers, csrf } = await demarrer(t, { python: lanceur, env: { ATELIER3D_COMMANDES: '1' } });
  const page = await fetch(admin + route + 'notifications?page=2&imprimante=' + 'a'.repeat(32), { headers });
  assert.equal(page.status, 200);
  assert.equal(page.headers.get('cache-control'), 'private, no-store');
  assert.equal((await page.json()).etat, 'disponible');
  assert.equal((await fetch(admin + route + 'notifications-centre', { headers })).status, 404);
  const centre = '/admin/api/prive/notifications/centre';
  assert.equal((await fetch(publique + centre, { headers })).status, 404);
  assert.equal((await fetch(admin + centre)).status, 401);
  assert.equal(typeof releverCentre, 'function');
  await releverCentre();
  const lireCentre = async () => (await (await fetch(admin + centre, { headers })).json()).entrees;
  const [avis] = await lireCentre();
  assert.equal(avis.type, 'anycubic-terminee');
  assert.equal(avis.lu, false);
  for (const [action, corps] of [['lire', { id: avis.id }], ['effacer', { ids: [avis.id] }]]) {
    const reponse = await fetch(admin + centre + '/' + action, {
      method: 'POST', headers: { ...headers, Origin: admin, 'X-CSRF': csrf, 'Content-Type': 'application/json' },
      body: JSON.stringify(corps),
    });
    assert.equal(reponse.status, 200);
  }
  await releverCentre();
  assert.deepEqual(await lireCentre(), []);
  const envoyer = (action, corps) => fetch(admin + route + 'notifications/' + action, {
    method: 'POST', headers: { ...headers, Origin: admin, 'X-CSRF': csrf, 'Content-Type': 'application/json' },
    body: JSON.stringify(corps),
  });
  const plan = await envoyer('effacer/preparer', { cles: ['b'.repeat(32), 'c'.repeat(32)] });
  assert.deepEqual(await plan.json(), { jeton: 'd'.repeat(32), nombre: 2 });
  assert.deepEqual(await (await envoyer('effacer', { jeton: 'd'.repeat(32), saisie: 'EFFACER' })).json(), { etat: 'acceptee' });
  assert.deepEqual(await (await envoyer('lire', { cles: ['b'.repeat(32)] })).json(), { etat: 'partielle' });
  assert.equal((await envoyer('lire', { cles: ['b'.repeat(32)] })).status, 503, 'état inconnu refusé');
});

test('les fichiers internes et USB sont privés et refusent les chemins fournis', async t => {
  const { publique, admin, headers, csrf } = await demarrer(t, { env: { AUTH_DESACTIVEE: '1' } });
  const chemin = route + 'fichiers-imprimante';
  const lecteur = '?source=usb&dossier=racine';
  assert.equal((await fetch(publique + chemin + lecteur, { headers })).status, 404);
  assert.equal((await fetch(admin + chemin + lecteur)).status, 401);
  for (const suffixe of ['?source=lan&dossier=racine', '?source=usb&dossier=%2FProjets', lecteur + '&path=%2F']) {
    assert.equal((await fetch(admin + chemin + suffixe, { headers })).status, 400);
  }
  assert.equal((await fetch(admin + chemin + '/apercu?source=usb&ref=racine', { headers })).status, 400);
  const suppression = (base, phase, entetes, corps) => fetch(base + chemin + '/supprimer/' + phase, {
    method: 'POST', headers: { ...entetes, 'Content-Type': 'application/json' }, body: JSON.stringify(corps),
  });
  const choix = { source: 'usb', reference: 'a'.repeat(32) };
  assert.equal((await suppression(publique, 'preparer', headers, choix)).status, 405);
  assert.equal((await suppression(admin, 'preparer', {}, choix)).status, 401);
  assert.equal((await suppression(admin, 'preparer', { ...headers, Origin: admin, 'X-CSRF': csrf }, choix)).status, 403);
  const active = await demarrer(t, { env: { ATELIER3D_COMMANDES: '1' } });
  const autorise = { ...active.headers, Origin: active.admin, 'X-CSRF': active.csrf };
  assert.equal((await suppression(active.admin, 'preparer', { ...autorise, 'X-CSRF': 'fictif' }, choix)).status, 403);
  assert.equal((await suppression(active.admin, 'preparer', autorise, { ...choix, chemin: '/Fictif' })).status, 400);
  assert.equal((await suppression(active.admin, 'confirmer', autorise, { jeton: choix.reference })).status, 400);
});

test('le renommage de l’imprimante exige le mode commandes, une vraie session, le CSRF et RENOMMER', async t => {
  const { publique, admin, headers, csrf } = await demarrer(t, { env: { AUTH_DESACTIVEE: '1' } });
  const renommage = (base, phase, entetes, corps) => fetch(base + route + 'imprimante/renommer' + phase, {
    method: 'POST', headers: { ...entetes, 'Content-Type': 'application/json' }, body: JSON.stringify(corps),
  });
  const choix = { nom: 'Atelier fictif' };
  assert.equal((await renommage(publique, '/preparer', headers, choix)).status, 405);
  assert.equal((await renommage(admin, '/preparer', {}, choix)).status, 401);
  assert.equal((await renommage(admin, '/preparer', { ...headers, Origin: admin, 'X-CSRF': csrf }, choix)).status, 403);
  const active = await demarrer(t, { env: { ATELIER3D_COMMANDES: '1' } });
  const autorise = { ...active.headers, Origin: active.admin, 'X-CSRF': active.csrf };
  assert.equal((await renommage(active.admin, '/preparer', { ...autorise, 'X-CSRF': 'fictif' }, choix)).status, 403);
  for (const corps of [{ nom: '' }, { nom: '   ' }, { nom: 'a'.repeat(257) }, { nom: 12 }, { ...choix, id: 12 }]) {
    assert.equal((await renommage(active.admin, '/preparer', autorise, corps)).status, 400);
  }
  for (const corps of [{ jeton: 'a'.repeat(32) }, { jeton: 'a'.repeat(32), saisie: 'renommer' },
    { jeton: '/faux', saisie: 'RENOMMER' }]) {
    assert.equal((await renommage(active.admin, '', autorise, corps)).status, 400);
  }
});

test('le renommage relaie la session au lecteur et projette le plan sans champ interne', async t => {
  const temporaire = await mkdtemp('/tmp/atelier-renommage-');
  t.after(() => rm(temporaire, { recursive: true, force: true }));
  const moteur = join(temporaire, 'moteur.cjs'), lanceur = join(temporaire, 'lanceur');
  await writeFile(moteur, `
    const assert = require('node:assert/strict');
    require('node:http').createServer(async (req, res) => {
      if (req.url === '/etat') return res.end('{}');
      let recu = '';
      for await (const bloc of req) recu += bloc;
      const { session, ...corps } = JSON.parse(recu);
      assert.match(session, /^[a-f0-9]{64}$/);
      assert.equal(req.headers.cookie, undefined);
      assert.equal(req.headers['x-csrf'], undefined);
      if (req.url === '/imprimante/renommer/preparer') {
        assert.deepEqual(corps, { nom: 'Atelier du garage' });
        return res.end(JSON.stringify({ jeton: 'd'.repeat(32), ancien: 'Atelier fictif', nom: 'Atelier du garage', interne: 12 }));
      }
      assert.equal(req.url, '/imprimante/renommer');
      assert.deepEqual(corps, { jeton: 'd'.repeat(32), saisie: 'RENOMMER' });
      res.end(JSON.stringify({ etat: 'acceptee', interne: 12 }));
    }).listen(process.argv[2]);
  `);
  await writeFile(lanceur, `#!/bin/sh\nexec "${process.execPath}" "${moteur}" "$3"\n`, { mode: 0o700 });
  const { admin, headers, csrf } = await demarrer(t, { python: lanceur, env: { ATELIER3D_COMMANDES: '1' } });
  const envoyer = (suffixe, corps) => fetch(admin + route + 'imprimante/renommer' + suffixe, {
    method: 'POST', headers: { ...headers, Origin: admin, 'X-CSRF': csrf, 'Content-Type': 'application/json' },
    body: JSON.stringify(corps),
  });
  const plan = await envoyer('/preparer', { nom: 'Atelier du garage' });
  assert.equal(plan.status, 200);
  assert.deepEqual(await plan.json(), { jeton: 'd'.repeat(32), ancien: 'Atelier fictif', nom: 'Atelier du garage' });
  const resultat = await envoyer('', { jeton: 'd'.repeat(32), saisie: 'RENOMMER' });
  assert.equal(resultat.status, 200);
  assert.deepEqual(await resultat.json(), { etat: 'acceptee' });
});

test('le flux caméra authentifié fonctionne avec commandes physiques désactivées et une action fermée', async t => {
  const temporaire = await mkdtemp('/tmp/atelier-camera-');
  t.after(() => rm(temporaire, { recursive: true, force: true }));
  const moteur = join(temporaire, 'moteur.cjs'), lanceur = join(temporaire, 'lanceur');
  await writeFile(moteur, `
    require('node:http').createServer(async (req, res) => {
      if (req.url === '/etat') return res.end(JSON.stringify({ camera_disponible: true }));
      if (req.url === '/pilotage/journal') return res.end(JSON.stringify({ journal: [
        { action: 'ouvrir-camera', date: 1, resultat: 'acceptee' }, { action: 'pause', date: 2, resultat: 'acceptee' },
      ] }));
      if (!['/camera/ouvrir', '/camera/presence', '/camera/fermer', '/camera/diagnostic'].includes(req.url) || req.method !== 'POST') {
        res.statusCode = 404; return res.end('{}');
      }
      let recu = '';
      for await (const bloc of req) recu += bloc;
      const champs = JSON.parse(recu);
      if (!/^[a-f0-9]{64}$/.test(champs.session) || Object.hasOwn(champs, 'order_id')
          || req.headers.cookie || req.headers['x-csrf']) {
        res.statusCode = 400; return res.end('{}');
      }
      const ouvrir = req.url === '/camera/ouvrir';
      if (champs.lecteur === 'f'.repeat(32)) {
        return res.end(JSON.stringify(ouvrir
          ? { etat: 'indisponible', echec: { raison: 'transport_non_pris_en_charge', interne: 'fictif',
            diagnostic: [{ id: 'demande', etat: 'ok', interne: 'fictif' }, { id: 'inconnu', etat: 'ok' }] } }
          : { etat: 'fermee', diagnostic: [{ id: 'acquittee', etat: 'ok', interne: 'fictif' }], interne: 'fictif' }));
      }
      res.end(JSON.stringify({ etat: req.url === '/camera/fermer' ? 'fermee' : 'ouverte',
        ...(ouvrir && { session: { client_uid: 12, duree_s: 30, interne: 'fictif' } }), interne: 'fictif',
      }));
    }).listen(process.argv[2]);
  `);
  await writeFile(lanceur, `#!/bin/sh\nexec "${process.execPath}" "${moteur}" "$3"\n`, { mode: 0o700 });
  const lignes = [];
  const { admin, publique, headers, csrf } = await demarrer(t, { python: lanceur, env: { ATELIER3D_COMMANDES: '0' },
    journal: ligne => lignes.push(String(ligne)) });
  const chemin = route + 'camera/';
  const lecteur = 'a'.repeat(32), imprimante = 'b'.repeat(32);
  const autorise = { ...headers, Origin: admin, 'X-CSRF': csrf };
  const envoyer = (base, action, corps, entetes = autorise) => fetch(base + chemin + action, {
    method: 'POST', headers: { ...entetes, 'Content-Type': 'application/json' }, body: JSON.stringify(corps),
  });
  assert.equal((await envoyer(publique, 'ouvrir', { lecteur, imprimante })).status, 405);
  assert.equal((await envoyer(admin, 'ouvrir', { lecteur, imprimante }, {})).status, 401);
  assert.equal((await envoyer(admin, 'ouvrir', { lecteur, imprimante }, { ...headers, Origin: admin })).status, 403);
  // #892 : chaque écriture de la caméra exige la session, l’origine exacte et le jeton CSRF.
  for (const [action, corps] of [['ouvrir', { lecteur, imprimante }], ['presence', { lecteur }], ['fermer', { lecteur }],
    ['diagnostic', { lecteur }], ['echec', { lecteur, raison: 'injoignable' }]]) {
    assert.equal((await envoyer(admin, action, corps, { Origin: admin, 'X-CSRF': csrf })).status, 401, action + ' sans session');
    assert.equal((await envoyer(admin, action, corps, { ...headers, 'X-CSRF': csrf })).status, 403, action + ' sans origine');
    assert.equal((await envoyer(admin, action, corps, { ...headers, Origin: 'https://autre.invalid', 'X-CSRF': csrf })).status, 403,
      action + ' d’une autre origine');
    assert.equal((await envoyer(admin, action, corps, { ...headers, Origin: admin })).status, 403, action + ' sans CSRF');
    assert.equal((await envoyer(admin, action, corps, { ...headers, Origin: admin, 'X-CSRF': 'f'.repeat(64) })).status, 403,
      action + ' avec un faux CSRF');
  }
  assert.equal((await envoyer(admin, 'ouvrir', { lecteur, imprimante, order_id: 4 })).status, 400);
  assert.equal((await envoyer(admin, 'fermer', { lecteur, imprimante })).status, 400);
  const debut = await envoyer(admin, 'ouvrir', { lecteur, imprimante });
  assert.equal(debut.status, 200);
  assert.equal(debut.headers.get('Cache-Control'), 'private, no-store');
  assert.deepEqual(await debut.json(), { etat: 'ouverte', session: { client_uid: 12, duree_s: 30 } });
  assert.deepEqual(await (await envoyer(admin, 'presence', { lecteur })).json(), { etat: 'ouverte' });
  assert.deepEqual(await (await envoyer(admin, 'fermer', { lecteur })).json(), { etat: 'fermee' });
  const echec = 'f'.repeat(32);
  assert.deepEqual(await (await envoyer(admin, 'ouvrir', { lecteur: echec, imprimante })).json(), {
    etat: 'indisponible', echec: { raison: 'transport_non_pris_en_charge', diagnostic: [{ id: 'demande', etat: 'ok' }] } });
  assert.deepEqual(await (await envoyer(admin, 'diagnostic', { lecteur: echec })).json(), {
    etat: 'fermee', diagnostic: [{ id: 'acquittee', etat: 'ok' }] });
  const journal = await fetch(admin + route + 'commandes/journal', { headers }).then(r => r.json());
  assert.deepEqual(journal, { actives: false, journal: [{ action: 'ouvrir-camera', date: 1, resultat: 'acceptee' }] });
  // #875 : un direct sans image laisse une trace au journal, d’un code fixe, sans rien relayer au lecteur.
  assert.equal((await envoyer(admin, 'echec', { lecteur, raison: 'injoignable' }, {})).status, 401);
  assert.equal((await envoyer(admin, 'echec', { lecteur, raison: 'injoignable' }, { ...headers, Origin: admin })).status, 403);
  for (const corps of [{ lecteur, raison: 'wss://hote-fictif.invalid' }, { lecteur }, { lecteur: 'x', raison: 'injoignable' },
    { lecteur, raison: 'injoignable', url: 'https://fictif.invalid' }]) {
    assert.equal((await envoyer(admin, 'echec', corps)).status, 400);
  }
  const trace = await envoyer(admin, 'echec', { lecteur, raison: 'injoignable' });
  assert.equal(trace.status, 200);
  assert.deepEqual(await trace.json(), { etat: 'notee' });
  const traces = lignes.filter(l => l.includes('camera_'));
  assert.equal(traces.length, 1);
  assert.match(traces[0], /AVERTISSEMENT.*Caméra de l’imprimante injoignable : aucune image dans le délai\..*camera_injoignable/);
  assert.doesNotMatch(lignes.join('\n'), /fictif\.invalid|a{32}/);
});

test('le diagnostic est privé, la capture exige la session, l’origine et le CSRF, et seule la forme des rapports traverse', async t => {
  const temporaire = await mkdtemp('/tmp/atelier-diagnostic-');
  t.after(() => rm(temporaire, { recursive: true, force: true }));
  const moteur = join(temporaire, 'moteur.cjs'), lanceur = join(temporaire, 'lanceur');
  await writeFile(moteur, `
    const echantillon = { secondes: 1.5, nature: 'tempature', etiquettes: { type: 'tempature' }, repetitions: 2,
      champs: { 'data.buse': { type: 'décimal' }, 'data.slots': { type: 'liste', longueur: 4 } },
      cles_masquees: 0, tronque: false, valeur_brute: 'a-exclure-fictive' };
    const capture = { version: 1, en_cours: true, fenetre_s: 300, ecoule_s: 4, recus: { mqtt: 2, cloud: 0 },
      echantillons: { mqtt: [echantillon], cloud: [] } };
    const diagnostic = { constats: ['horloge_decalee'], age_cloud_s: 12, flux_mqtt: 'actif', ecart_horloge_s: -300.5, capture };
    require('node:http').createServer(async (req, res) => {
      if (req.url === '/etat') return res.end('{}');
      let recu = '';
      for await (const bloc of req) recu += bloc;
      if (req.url === '/diagnostic' && req.method === 'GET') return res.end(JSON.stringify(diagnostic));
      if (req.url === '/diagnostic/capture' && req.method === 'POST' && recu === '{}' && !req.headers.cookie) {
        return res.end(JSON.stringify({ etat: 'demarree' }));
      }
      res.statusCode = 404; res.end('{}');
    }).listen(process.argv[2]);
  `);
  await writeFile(lanceur, `#!/bin/sh\nexec "${process.execPath}" "${moteur}" "$3"\n`, { mode: 0o700 });
  const { admin, publique, headers, csrf } = await demarrer(t, { python: lanceur, env: { ATELIER3D_COMMANDES: '0' } });
  const lecture = route + 'diagnostic', capture = lecture + '/capture';
  assert.equal((await fetch(publique + lecture, { headers })).status, 404);
  assert.equal((await fetch(admin + lecture)).status, 401);
  assert.equal((await fetch(admin + lecture + '?x=1', { headers })).status, 400);
  assert.equal((await fetch(admin + capture, { headers })).status, 405);
  const poster = (base, entetes, corps = '{}') => fetch(base + capture, {
    method: 'POST', headers: { ...entetes, 'Content-Type': 'application/json' }, body: corps });
  const autorise = { ...headers, Origin: admin, 'X-CSRF': csrf };
  assert.equal((await poster(publique, autorise)).status, 405);
  assert.equal((await poster(admin, {})).status, 401);
  assert.equal((await poster(admin, { ...headers, Origin: admin })).status, 403);
  assert.equal((await poster(admin, { ...autorise, Origin: publique })).status, 403);
  assert.equal((await poster(admin, autorise, '{"x":1}')).status, 400);
  assert.equal((await poster(admin, autorise, '[]')).status, 400);
  const demarree = await poster(admin, autorise);
  assert.equal(demarree.status, 200);
  assert.equal(demarree.headers.get('Cache-Control'), 'private, no-store');
  assert.deepEqual(await demarree.json(), { etat: 'demarree' });
  // Le lecteur ajoute ici un champ brut : la projection le retire plutôt que de le relayer.
  const projete = await fetch(admin + lecture, { headers });
  assert.equal(projete.status, 200);
  assert.equal(projete.headers.get('Cache-Control'), 'private, no-store');
  const corps = await projete.json();
  assert.deepEqual(corps.constats, ['horloge_decalee']);
  assert.equal(corps.capture.echantillons.mqtt[0].champs['data.slots'].longueur, 4);
  assert.doesNotMatch(JSON.stringify(corps), /a-exclure-fictive|valeur_brute/);
});

test('la projection du diagnostic ne garde que les formes, et refuse toute valeur ou forme hors contrat', async () => {
  const { projeterDiagnostic } = await import('../diagnostic-rapports.mjs');
  const base = { constats: [], age_cloud_s: null, flux_mqtt: 'repos', ecart_horloge_s: null, capture: null };
  assert.deepEqual(projeterDiagnostic(base), base);
  const echantillon = { secondes: 0, nature: 'fan', etiquettes: {}, repetitions: 1, champs: {}, cles_masquees: 0,
    tronque: false };
  const capture = { en_cours: false, fenetre_s: 300, ecoule_s: 300, recus: { mqtt: 1, cloud: 0 },
    echantillons: { mqtt: [echantillon], cloud: [] } };
  const projetee = projeterDiagnostic({ ...base, constats: ['cloud_ancien'], age_cloud_s: 200, ecart_horloge_s: -3.2,
    capture: { ...capture, interne: 'a-exclure-fictive' } });
  assert.deepEqual(projetee.capture.recus, { mqtt: 1, cloud: 0 });
  assert.doesNotMatch(JSON.stringify(projetee), /a-exclure-fictive/);
  const avec = champs => ({ ...base, capture: { ...capture, echantillons: { mqtt: [{ ...echantillon, ...champs }], cloud: [] } } });
  const mauvais = [
    { ...base, constats: ['inconnu'] }, { ...base, constats: ['mqtt_muet', 'mqtt_muet'] }, { ...base, flux_mqtt: 'x' },
    { ...base, age_cloud_s: -1 }, { ...base, age_cloud_s: '3' }, { ...base, ecart_horloge_s: NaN },
    { ...base, constats: null }, { ...base, capture: { ...capture, en_cours: 'oui' } },
    { ...base, capture: { ...capture, echantillons: { ...capture.echantillons, mqtt: new Array(81).fill(echantillon) } } },
    avec({ nature: 'valeur libre' }), avec({ etiquettes: { type: 'a b' } }), avec({ etiquettes: { autre: 'x' } }),
    avec({ champs: { 'a b': { type: 'entier' } } }),
    avec({ champs: { champ: { type: 'entier', valeur: 12 } } }), avec({ champs: { champ: { type: 'secret' } } }),
    null, [], 'x',
  ];
  for (const cas of mauvais) assert.throws(() => projeterDiagnostic(cas), /Diagnostic invalide/);
});

test('les notes du micrologiciel sont privées, en lecture seule et projetées en texte brut', async t => {
  const temporaire = await mkdtemp('/tmp/atelier-micrologiciel-');
  t.after(() => rm(temporaire, { recursive: true, force: true }));
  const moteur = join(temporaire, 'moteur.cjs'), lanceur = join(temporaire, 'lanceur');
  await writeFile(moteur, `
    const notes = { etat: 'disponible', version_actuelle: '1.2.0.0', version_disponible: '1.2.3.4', obligatoire: false,
      wiki_indisponible: false, interne: 'a-exclure-fictive',
      notes: [{ role: 'disponible', version: '1.2.3.4', source: 'wiki', publie: '2026-01-15', lignes: ['Ligne\\u0007 fictive'], jeton: 'a-exclure-fictive' }] };
    require('node:http').createServer((req, res) => {
      if (req.url === '/etat') return res.end('{}');
      if (req.url === '/micrologiciel' && req.method === 'GET') return res.end(JSON.stringify(notes));
      res.statusCode = 404; res.end('{}');
    }).listen(process.argv[2]);
  `);
  await writeFile(lanceur, `#!/bin/sh\nexec "${process.execPath}" "${moteur}" "$3"\n`, { mode: 0o700 });
  const { admin, publique, headers, csrf } = await demarrer(t, { python: lanceur });
  const lecture = route + 'micrologiciel';
  assert.equal((await fetch(publique + lecture, { headers })).status, 404);
  assert.equal((await fetch(admin + lecture)).status, 401);
  assert.equal((await fetch(admin + lecture + '?x=1', { headers })).status, 400);
  for (const methode of ['POST', 'PUT', 'PATCH', 'DELETE']) {
    const reponse = await fetch(admin + lecture, { method: methode, headers: { ...headers, Origin: admin, 'X-CSRF': csrf,
      'Content-Type': 'application/json' }, body: '{}' });
    assert.equal(reponse.status, 405, methode);
    assert.equal(reponse.headers.get('Allow'), 'GET');
  }
  const reponse = await fetch(admin + lecture, { headers });
  assert.equal(reponse.status, 200);
  assert.equal(reponse.headers.get('Cache-Control'), 'private, no-store');
  const corps = await reponse.json();
  assert.equal(corps.notes[0].lignes[0], 'Ligne  fictive');
  assert.doesNotMatch(JSON.stringify(corps), /a-exclure-fictive/);
});

test('la projection des notes du micrologiciel refuse toute forme hors contrat', async () => {
  const { projeterMicrologiciel } = await import('../micrologiciel.mjs');
  const note = { role: 'actuelle', version: '1.2.0.0', source: 'cloud', publie: null, lignes: ['Texte <b>brut</b>'] };
  const base = { etat: 'disponible', version_actuelle: '1.2.0.0', version_disponible: null, obligatoire: false,
    wiki_indisponible: true, notes: [note] };
  assert.deepEqual(projeterMicrologiciel({ etat: 'cloud_indisponible', interne: 'x' }), { etat: 'cloud_indisponible' });
  assert.deepEqual(projeterMicrologiciel(base), base);
  const mauvais = [
    { ...base, etat: 'autre' }, { ...base, notes: [{ ...note, source: 'ailleurs' }] },
    { ...base, notes: [{ ...note, version: 'x.y' }] }, { ...base, notes: [{ ...note, publie: 'hier' }] },
    { ...base, notes: [{ ...note, lignes: [] }] }, { ...base, notes: [{ ...note, lignes: [1] }] },
    { ...base, notes: [{ ...note, lignes: ['x'.repeat(401)] }] }, { ...base, notes: [note, note] },
    { ...base, version_actuelle: '1.2.0.0; rm' }, { ...base, obligatoire: 'oui' }, null, [],
  ];
  for (const cas of mauvais) assert.throws(() => projeterMicrologiciel(cas), /Notes de micrologiciel invalides/);
});
