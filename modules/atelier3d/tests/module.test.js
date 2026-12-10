import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { request } from 'node:http';
import { join } from 'node:path';
import { appsNativesVisibles } from '../../../web/public/affichage.js';
import { definirModules } from '../../../web/public/modules-apps.js';
import { qualifierEtat } from '../module.mjs';
import { creerRouteur } from '../routeur.mjs';
import { route, assets, demarrer } from './serveur-atelier-fictif.mjs';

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
      const png = 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAIAAACQd1PeAAAADElEQVR4nGP4z8AAAAMBAQDJ/pLvAAAAAElFTkSuQmCC';
      if (req.url === '/apercu-impression?ref=' + 'a'.repeat(32)) {
        return res.end(JSON.stringify({ format: 'png', image: png }));
      }
      if (req.url === '/fichiers-cloud/apercu?ref=' + 'a'.repeat(32)) {
        return res.end(JSON.stringify({ png }));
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

test('la passerelle sert l’aperçu privé PNG ou JPEG et refuse un format incohérent', async () => {
  const png = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAIAAACQd1PeAAAADElEQVR4nGP4z8AAAAMBAQDJ/pLvAAAAAElFTkSuQmCC', 'base64');
  const jpeg = Buffer.from('ffd8' + '00'.repeat(29) + 'ffd9', 'hex');
  const ref = 'a'.repeat(32);
  for (const [format, contenu, statut] of [['png', png, 200], ['jpeg', jpeg, 200], ['jpeg', png, 404]]) {
    const reponse = {
      entetes: {}, setHeader(nom, valeur) { this.entetes[nom] = valeur; },
      writeHead(code, entetes) { this.code = code; Object.assign(this.entetes, entetes); },
      end(corps) { this.corps = corps; },
    };
    const servir = creerRouteur({
      operations: {}, connecter: async () => 'fictif',
      appeler: async (_socket, chemin, _corps, limite) => {
        assert.equal(chemin, '/apercu-impression?ref=' + ref);
        assert.equal(limite, 720 * 1024);
        return { statut: 200, donnees: { format, image: contenu.toString('base64') } };
      },
    });
    await servir({ method: 'GET' }, reponse, new URL(route + 'apercu-impression?ref=' + ref, 'http://exemple.invalid'));
    assert.equal(reponse.code, statut);
    assert.equal(reponse.entetes['Cache-Control'], 'private, no-store');
    if (statut === 200) {
      assert.equal(reponse.entetes['Content-Type'], 'image/' + format);
      assert.equal(reponse.entetes['X-Content-Type-Options'], 'nosniff');
      assert.deepEqual(reponse.corps, contenu);
    }
  }
});
