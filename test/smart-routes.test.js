// Santé SMART (#753) : état reçu du superviseur et route privée. Refus sans session, en rôle public et module Serveur retiré.
import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { creerEtatSmart, etatSmartProcessus } from '../server/smart/etat.js';
import { creerApplication } from './serveur-fixture.mjs';

const exemple = (nom) => readFileSync(new URL(`./exemples/smart/${nom}.json`, import.meta.url), 'utf8');
const message = (disques, releve = 1_765_000_000_000) => ({ type: 'smart', releve, disques });

test('état : absent sans canal, en attente avant le premier relevé', () => {
  assert.deepEqual(creerEtatSmart().lire(), { disponible: false });
  assert.deepEqual(creerEtatSmart({ active: true }).lire(), { disponible: true, releve: null, disques: [], resume: { total: 0, ok: 0, attention: 0, critique: 0, inconnu: 0, veille: 0, pire: 'inconnu' } });
});

test('état : messages invalides ignorés, disques analysés, nom inconnu écarté', () => {
  const etat = creerEtatSmart({ active: true });
  for (const m of [null, 'smart', { type: 'autre' }, message('x'), message([], 'hier'), message(Array.from({ length: 17 }, () => ({ nom: 'sda', sortie: '{}' })))]) {
    assert.equal(etat.recevoir(m), false);
  }
  assert.equal(etat.lire().releve, null);
  assert.equal(etat.recevoir(message([{ nom: 'sda', code: 0, sortie: exemple('sata-sain') }, { nom: '../x', sortie: '{}' },
    { nom: 'sda', sortie: exemple('sata-defaillant') }, { nom: 'nvme0', code: 0, sortie: exemple('nvme') }, { nom: 'sdc', code: null, sortie: null, motif: 'delai' }])), true);
  const lu = etat.lire();
  assert.deepEqual(lu.disques.map((d) => [d.nom, d.etat]), [['sda', 'ok'], ['nvme0', 'ok'], ['sdc', 'inconnu']]);
  assert.equal(lu.disques[2].motif, 'delai');
  assert.equal(lu.resume.pire, 'ok');
  assert.equal(lu.disques[0].releve, 1_765_000_000_000);
});

test('état : un disque en veille garde son dernier relevé, un disque retiré disparaît', () => {
  const etat = creerEtatSmart({ active: true });
  etat.recevoir(message([{ nom: 'sda', sortie: exemple('sata-defaillant') }, { nom: 'sdb', sortie: exemple('sata-sain') }], 1000));
  etat.recevoir(message([{ nom: 'sda', sortie: exemple('veille') }], 2000));
  const [sda, ...reste] = etat.lire().disques;
  assert.deepEqual(reste, []);
  assert.equal(sda.etat, 'critique');
  assert.equal(sda.veille, true);
  assert.equal(sda.releve, 1000);
  assert.equal(etat.lire().releve, 2000);
  // Jamais lu avant sa mise en veille : l'état reste « veille ».
  etat.recevoir(message([{ nom: 'sdd', sortie: exemple('veille') }], 3000));
  assert.equal(etat.lire().disques[0].etat, 'veille');
});

test('canal du superviseur : écouté seulement sur demande, sans retenir le processus', () => {
  const processus = Object.assign(new EventEmitter(), { send() {}, channel: { unref() { this.libere = true; } } });
  etatSmartProcessus({}, processus);
  assert.equal(processus.listenerCount('message'), 0);
  const etat = etatSmartProcessus({ IPORTAIL_SMART_CANAL: '1' }, processus);
  assert.equal(processus.listenerCount('message'), 1);
  assert.ok(processus.channel.libere);
  processus.emit('message', message([{ nom: 'nvme0', sortie: exemple('nvme') }]));
  assert.equal(etat.lire().disques[0].type, 'nvme');
  // Sans canal IPC (portail lancé seul), rien n'est écouté même si la variable est présente.
  const seul = new EventEmitter();
  assert.deepEqual(etatSmartProcessus({ IPORTAIL_SMART_CANAL: '1' }, seul).lire(), { disponible: false });
  assert.equal(seul.listenerCount('message'), 0);
});

function preparer(t, options = {}) {
  const dir = mkdtempSync(join(tmpdir(), 'portail-smart-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const smart = creerEtatSmart({ active: true });
  smart.recevoir(message([{ nom: 'sda', sortie: exemple('sata-defaillant') }]));
  const app = creerApplication({ dossierDonnees: dir, env: { DEV: '1', EXIGER_2FA: '0', ...options.env }, journal: () => {}, sources: {}, medias: {}, smart, modulesActifs: ['serveur'], ...options });
  return app;
}

async function appeler(serveur, url, { method = 'GET', cookie, csrf } = {}) {
  let statut, corps = '';
  const entetes = {};
  const requete = Object.assign(new EventEmitter(), { url, method, socket: { remoteAddress: '127.0.0.1' }, destroy() {},
    headers: { host: 'localhost', origin: 'http://localhost', ...(cookie ? { cookie } : {}), ...(csrf ? { 'x-csrf': csrf } : {}) } });
  setTimeout(() => requete.emit('end'), 5);
  await serveur.listeners('request')[0](requete, { setHeader(n, v) { entetes[n.toLowerCase()] = v; },
    writeHead(code, h = {}) { statut = code; for (const [n, v] of Object.entries(h)) entetes[n.toLowerCase()] = v; }, end(c) { if (c) corps += c; } });
  return { statut, entetes, corps };
}

test('route privée : session exigée, lecture seule, réponse hors cache, sans numéro de série', async (t) => {
  const app = preparer(t);
  const chemin = '/admin/api/prive/smart';
  assert.equal((await appeler(app.admin, chemin)).statut, 401);
  const cookie = app.auth.nomCookie + '=' + app.auth.creerSession().jeton;
  const csrf = app.auth.session({ headers: { cookie } }, { passif: true }).csrf;
  const ok = await appeler(app.admin, chemin, { cookie });
  assert.equal(ok.statut, 200);
  assert.equal(ok.entetes['cache-control'], 'no-store');
  const donnees = JSON.parse(ok.corps);
  assert.equal(donnees.disponible, true);
  assert.equal(donnees.disques[0].etat, 'critique');
  assert.doesNotMatch(ok.corps, /FICTIF-0002|serial/);
  for (const method of ['POST', 'PUT', 'DELETE']) assert.equal((await appeler(app.admin, chemin, { method, cookie, csrf })).statut, 405);
  // Le rôle public ne connaît aucune route privée, avec ou sans session.
  assert.equal((await appeler(app.publique, chemin)).statut, 404);
  assert.equal((await appeler(app.publique, chemin, { cookie })).statut, 404);
});

test('route privée : le mode local sans mot de passe ne suffit pas', async (t) => {
  const app = preparer(t, { env: { DEV: '1', EXIGER_2FA: '0', AUTH_DESACTIVEE: '1' } });
  assert.equal((await appeler(app.admin, '/admin/api/prive/smart')).statut, 401);
});

test('route privée : absente quand l’app Serveur est retirée', async (t) => {
  const app = preparer(t, { env: { DEV: '1', EXIGER_2FA: '0', MODULES_DESACTIVES: 'serveur' } });
  const cookie = app.auth.nomCookie + '=' + app.auth.creerSession().jeton;
  assert.equal((await appeler(app.admin, '/admin/api/prive/smart', { cookie })).statut, 404);
});
