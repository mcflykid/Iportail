// Module privé Notifications : routes de l’historique et des pauses (session, origine, CSRF, validation).
import assert from 'node:assert/strict';
import test from 'node:test';
import { DatabaseSync } from 'node:sqlite';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { once } from 'node:events';
import { Duplex } from 'node:stream';
import { creerApplication } from '../../../test/serveur-fixture.mjs';
import { creerCentreNotifications } from '../../../server/supervision/centre-notifications.js';

const HISTORIQUE = '/admin/api/prive/notifications/historique';
const PAUSES = '/admin/api/prive/notifications/pauses';

async function montage(t, env = {}, role, modulesActifs = ['notifications']) {
  const dossier = await mkdtemp(join(tmpdir(), 'iportail-module-notifications-'));
  const app = creerApplication({ dossierDonnees: dossier, modulesActifs, journal() {}, ...(role && { role }), env: { SUPERVISION_ACTIVE: '1', ...env } });
  t.after(async () => { await app.supervision?.arreter(); await app.arreterModules?.(); await rm(dossier, { recursive: true, force: true }); });
  if (!app.auth) return { app, dossier };
  const session = app.auth.creerSession();
  const cookie = app.auth.nomCookie + '=' + session.jeton;
  const csrf = app.auth.session({ headers: { cookie } }).csrf;
  return { app, dossier, cookie, csrf };
}

// Le parseur et le routeur HTTP de production, sur un flux local en mémoire.
async function requete(serveur, chemin, { methode = 'GET', cookie, csrf, origine, corps } = {}) {
  const octets = [];
  const socket = new Duplex({ read() {}, write(chunk, _e, suivant) { octets.push(chunk); suivant(); } });
  Object.defineProperty(socket, 'remoteAddress', { value: '127.0.0.1' });
  const fin = once(socket, 'finish');
  serveur.emit('connection', socket);
  const contenu = corps === undefined ? '' : JSON.stringify(corps);
  const entetes = [`${methode} ${chemin} HTTP/1.1`, 'Host: localhost', 'Connection: close', 'Content-Length: ' + Buffer.byteLength(contenu)];
  if (cookie) entetes.push('Cookie: ' + cookie);
  if (csrf) entetes.push('X-CSRF: ' + csrf);
  if (origine) entetes.push('Origin: ' + origine);
  if (corps !== undefined) entetes.push('Content-Type: application/json');
  socket.push(Buffer.from(entetes.join('\r\n') + '\r\n\r\n' + contenu));
  await fin;
  socket.destroy();
  const [brut, texte = ''] = Buffer.concat(octets).toString('utf8').split('\r\n\r\n');
  let json = null;
  try { json = JSON.parse(texte); } catch { /* réponse vide */ }
  return { statut: Number(brut.split(' ')[1]), entetes: brut, json };
}

function ajouter(dossier, entrees) {
  const db = new DatabaseSync(join(dossier, 'supervision.sqlite'));
  try {
    const depot = creerCentreNotifications(db);
    return entrees.map((e) => depot.ajouter({ variante: 'incident', gravite: 'critique', date: Date.now(), ...e }));
  } finally { db.close(); }
}

test('les routes exigent une vraie session et restent absentes du rôle public', async (t) => {
  const { app } = await montage(t);
  for (const route of [HISTORIQUE, PAUSES + '/serveur']) {
    const reponse = await requete(app.admin, route);
    assert.equal(reponse.statut, 401, route);
  }
  const local = await montage(t, { AUTH_DESACTIVEE: '1' });
  assert.equal((await requete(local.app.admin, HISTORIQUE)).statut, 401);
  const publique = await montage(t, {}, 'public');
  assert.equal((await requete(publique.app.publique ?? publique.app.admin, HISTORIQUE)).statut, 404);
  assert.equal((await requete(app.publique, HISTORIQUE)).statut, 404);
});

test('MODULES_DESACTIVES retire l’app sans toucher au centre', async (t) => {
  const { app, cookie } = await montage(t, { MODULES_DESACTIVES: 'notifications' }, undefined, []);
  assert.equal((await requete(app.admin, '/app/modules/notifications/notifications.css', { cookie })).statut, 404);
  assert.equal((await requete(app.admin, HISTORIQUE, { cookie })).statut, 404);
  assert.equal((await requete(app.admin, '/admin/api/prive/notifications/non-lues', { cookie })).statut, 200);
});

test('l’historique, la lecture groupée et l’effacement respectent la sécurité', async (t) => {
  const { app, dossier, cookie, csrf } = await montage(t);
  const [raid, refus, masquee] = ajouter(dossier, [{ type: 'raid' }, { type: 'refus', gravite: 'avertissement' }, { type: 'vpn', masquee: true }]);
  const lecture = await requete(app.admin, HISTORIQUE, { cookie });
  assert.equal(lecture.statut, 200);
  assert.match(lecture.entetes, /cache-control: private, no-store/i);
  assert.deepEqual(lecture.json.entrees.map((e) => e.id).sort(), [raid, refus, masquee].sort());
  assert.deepEqual(lecture.json.pauses, []);
  assert.equal(lecture.json.retention, 7 * 86_400_000);
  const ecrire = (route, corps, extra = {}) => requete(app.admin, route, { methode: 'POST', cookie, csrf, origine: 'http://localhost', corps, ...extra });
  assert.equal((await ecrire(HISTORIQUE + '/lire', { ids: [raid] }, { csrf: 'incorrect' })).statut, 403);
  assert.equal((await ecrire(HISTORIQUE + '/lire', { ids: [raid] }, { origine: 'https://ailleurs.example' })).statut, 403);
  for (const ids of [[], [0], ['1'], [1.5], Array(501).fill(1), 'tout']) {
    assert.equal((await ecrire(HISTORIQUE + '/lire', { ids })).statut, 400, JSON.stringify(ids).slice(0, 20));
  }
  assert.equal((await ecrire(HISTORIQUE + '/lire', { ids: [raid, 99999] })).statut, 200);
  assert.equal((await ecrire(HISTORIQUE + '/effacer', { ids: [raid, refus, masquee] })).statut, 200);
  const apres = (await requete(app.admin, HISTORIQUE, { cookie })).json.entrees;
  assert.deepEqual(apres.map((e) => [e.id, e.securite]), [[refus, true]]);
  assert.equal((await requete(app.admin, HISTORIQUE + '/effacer', { cookie })).statut, 405);
});

test('une pause se pose avec une durée connue, jamais sur la sécurité, et se lève', async (t) => {
  const { app, cookie, csrf } = await montage(t);
  const ecrire = (methode, route, corps) => requete(app.admin, route, { methode, cookie, csrf, origine: 'http://localhost', corps });
  assert.equal((await ecrire('PUT', PAUSES, { source: 'securite', duree: '1h' })).statut, 400);
  assert.equal((await ecrire('PUT', PAUSES, { source: 'serveur', duree: '48h' })).statut, 400);
  assert.equal((await ecrire('PUT', PAUSES, { source: '../serveur', duree: '1h' })).statut, 400);
  const pose = await ecrire('PUT', PAUSES, { source: 'stockage', duree: '30min' });
  assert.equal(pose.statut, 200);
  assert.equal(pose.json.source, 'stockage');
  assert.ok(pose.json.jusqua > Date.now() && pose.json.jusqua <= Date.now() + 1_800_000);
  assert.deepEqual((await requete(app.admin, HISTORIQUE, { cookie })).json.pauses.map((p) => p.source), ['stockage']);
  assert.equal((await ecrire('DELETE', PAUSES + '/securite')).statut, 404);
  assert.equal((await ecrire('DELETE', PAUSES + '/stockage')).statut, 200);
  assert.deepEqual((await requete(app.admin, HISTORIQUE, { cookie })).json.pauses, []);
});

test('chaque écriture refuse l’absence de session, un jeton faux ou une origine étrangère, sans rien changer', async (t) => {
  const { app, dossier, cookie, csrf } = await montage(t);
  const [raid] = ajouter(dossier, [{ type: 'raid' }]);
  const bon = { cookie, csrf, origine: 'http://localhost' };
  for (const [methode, route, corps] of [['POST', HISTORIQUE + '/lire', { ids: [raid] }], ['POST', HISTORIQUE + '/effacer', { ids: [raid] }],
    ['PUT', PAUSES, { source: 'stockage', duree: '1h' }], ['DELETE', PAUSES + '/stockage']]) {
    for (const [extra, statut] of [[{ cookie: undefined }, 401], [{ csrf: undefined }, 403], [{ csrf: 'incorrect' }, 403],
      [{ origine: 'https://ailleurs.example' }, 403]]) {
      assert.equal((await requete(app.admin, route, { ...bon, ...extra, methode, corps })).statut, statut, `${methode} ${route} ${JSON.stringify(extra)}`);
    }
  }
  const { entrees, pauses } = (await requete(app.admin, HISTORIQUE, { cookie })).json;
  assert.deepEqual(entrees.map((e) => [e.id, e.lu]), [[raid, false]]);
  assert.deepEqual(pauses, []);
});
