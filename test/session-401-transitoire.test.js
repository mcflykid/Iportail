// #826 : un 401 isolé (tunnel, proxy, réponse venue d'ailleurs) fermait toute la session dans le navigateur.
// Données fictives uniquement. Le serveur reste seul juge : ces tests vérifient aussi que rien n'est assoupli.
import assert from 'node:assert/strict';
import test from 'node:test';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { jsonGet, lireReponsePortail } from '../web/public/dom.js';
import { creerAuth } from '../server/auth.js';

const CENTRE = '/admin/api/prive/notifications/centre';
const reponse = (statut, corps = {}) => new Response(JSON.stringify(corps), { status: statut, headers: { 'Content-Type': 'application/json' } });

// Faux réseau : chaque chemin reçoit la suite de réponses prévue, et chaque appel est noté.
function reseau(plan) {
  const appels = [];
  globalThis.fetch = async (chemin, options = {}) => {
    appels.push(`${options.method ?? 'GET'} ${chemin}`);
    const suite = plan[chemin];
    const r = Array.isArray(suite) ? suite.shift() : suite;
    return typeof r === 'function' ? r() : reponse(...r);
  };
  return appels;
}
function evenements() {
  const vus = [];
  globalThis.dispatchEvent = (e) => { vus.push(e.type); return true; };
  return vus;
}
test.afterEach(() => { delete globalThis.fetch; delete globalThis.dispatchEvent; });

test('un 401 isolé est revérifié auprès du serveur, puis la lecture est rejouée une fois', async () => {
  const appels = reseau({ [CENTRE]: [[401], [200, { entrees: [] }]], '/admin/api/etat': [[200, { connecte: true }]] });
  const vus = evenements();
  const r = await lireReponsePortail(CENTRE, { headers: { Accept: 'application/json' } });
  assert.equal(r.status, 200);
  assert.deepEqual(appels, [`GET ${CENTRE}`, 'GET /admin/api/etat', `GET ${CENTRE}`]);
  assert.deepEqual(vus, []);
});

test('jsonGet ne signale pas « session expirée » sur un 401 que le serveur dément', async () => {
  reseau({ [CENTRE]: [[401], [200, { entrees: [] }]], '/admin/api/etat': [[200, { connecte: true }]] });
  const vus = evenements();
  assert.deepEqual(await jsonGet(CENTRE), { entrees: [] });
  assert.deepEqual(vus, []);
});

test('une session réellement fermée reste fermée : 401 rendu, sans nouvel essai, et la page est prévenue', async () => {
  const appels = reseau({ [CENTRE]: [[401]], '/admin/api/etat': [[200, { connecte: false }]] });
  const vus = evenements();
  await assert.rejects(jsonGet(CENTRE), { statut: 401 });
  assert.deepEqual(appels, [`GET ${CENTRE}`, 'GET /admin/api/etat']);
  assert.deepEqual(vus, ['session-expiree']);
});

test('les 401 simultanés partagent une seule relecture de l’état', async () => {
  let etats = 0;
  reseau({
    [CENTRE]: [[401], [401], [401], [200, {}], [200, {}], [200, {}]],
    '/admin/api/etat': () => { etats++; return reponse(200, { connecte: true }); },
  });
  evenements();
  const r = await Promise.all([1, 2, 3].map(() => lireReponsePortail(CENTRE)));
  assert.deepEqual(r.map((x) => x.status), [200, 200, 200]);
  assert.equal(etats, 1);
});

test('aucune relecture pour une écriture, l’état lui-même, le mode local ou une panne réseau', async () => {
  let appels = reseau({ [CENTRE]: [[401]], '/admin/api/etat': [[200, { connecte: true }]] });
  assert.equal((await lireReponsePortail(CENTRE, { method: 'POST' })).status, 401);
  assert.deepEqual(appels, [`POST ${CENTRE}`]);

  appels = reseau({ '/admin/api/etat': [[401]] });
  assert.equal((await lireReponsePortail('/admin/api/etat')).status, 401);
  assert.deepEqual(appels, ['GET /admin/api/etat']);

  appels = reseau({ [CENTRE]: [[401]], '/admin/api/etat': [[200, { connecte: true, sansAuth: true }]] });
  assert.equal((await lireReponsePortail(CENTRE)).status, 401);
  assert.equal(appels.length, 2);

  appels = reseau({ [CENTRE]: [[401]], '/admin/api/etat': [() => { throw new TypeError('réseau'); }] });
  assert.equal((await lireReponsePortail(CENTRE)).status, 401);
  assert.equal(appels.length, 2);

  appels = reseau({ '/api/widget/lecture': [[401]] });
  assert.equal((await lireReponsePortail('/api/widget/lecture')).status, 401);
  assert.equal(appels.length, 1);
});

test('le second 401 d’une lecture rejouée est rendu tel quel (un seul nouvel essai)', async () => {
  const appels = reseau({ [CENTRE]: [[401], [401]], '/admin/api/etat': [[200, { connecte: true }]] });
  assert.equal((await lireReponsePortail(CENTRE)).status, 401);
  assert.equal(appels.length, 3);
});

test('le serveur note, au plus une fois par minute et sans jeton, les lectures privées refusées faute de session', async (t) => {
  const dossier = await mkdtemp(join(tmpdir(), 'iportail-401-'));
  t.after(() => rm(dossier, { recursive: true, force: true }));
  t.mock.timers.enable({ apis: ['Date'], now: Date.UTC(2026, 0, 1) });
  const lignes = [];
  const auth = creerAuth({ dossierDonnees: dossier, journal: (l) => { if (l.includes('Session refusée')) lignes.push(l); } });
  const PRIVE = '/admin/api/prive/notifications/centre';
  const requete = (jeton, url = PRIVE) => ({ url, headers: jeton === undefined ? {} : { cookie: `${auth.nomCookie}=${jeton}` } });
  const { jeton } = auth.creerSession();
  assert.ok(auth.session(requete(jeton)));
  assert.equal(auth.session(requete(undefined, '/admin/api/etat')), null);
  assert.equal(auth.session(requete(undefined, '/admin/api/disposition')), null);
  assert.deepEqual(lignes, [], 'un visiteur sans cookie hors des routes privées n’est pas un incident');

  // Lecture privée sans cookie : le navigateur ou un intermédiaire ne l'a pas présenté.
  assert.equal(auth.session(requete(undefined)), null);
  assert.deepEqual(lignes, ['[admin] Session refusée : 1 sans cookie, 0 cookie(s) inconnu(s), 0 expiré(s) depuis le dernier relevé.']);
  const faux = 'jeton-fictif-inconnu';
  for (let i = 0; i < 5; i++) assert.equal(auth.session(requete(faux)), null);
  assert.equal(lignes.length, 1, 'une ligne par minute au plus');
  t.mock.timers.tick(60_000);
  assert.equal(auth.session(requete(faux)), null);
  assert.match(lignes[1], /0 sans cookie, 6 cookie\(s\) inconnu\(s\), 0 expiré\(s\)/);
  for (const ligne of lignes) assert.ok(!ligne.includes(faux) && !ligne.includes(jeton));

  // La durée n'est pas assouplie : au-delà des 7 jours, la session est refusée et comptée comme expirée.
  t.mock.timers.tick(7 * 24 * 3600 * 1000 + 1);
  assert.equal(auth.session(requete(jeton)), null);
  assert.match(lignes.at(-1), /0 sans cookie, 0 cookie\(s\) inconnu\(s\), 1 expiré\(s\)/);
});

// Lecture d'état qui ne répond jamais (tunnel, proxy) : elle ne s'achève qu'à l'abandon de son signal.
const etatBloque = (vus) => (chemin, options = {}) => {
  vus.push(chemin);
  return new Promise((_, rejeter) => options.signal?.addEventListener('abort', () => rejeter(options.signal.reason)));
};

test('une relecture d’état bloquée est abandonnée : le 401 d’origine est rendu, sans nouvel essai', async (t) => {
  const vus = [];
  const bloquee = etatBloque(vus);
  globalThis.fetch = (chemin, options) => {
    if (chemin === '/admin/api/etat') return bloquee(chemin, options);
    vus.push(chemin);
    return Promise.resolve(reponse(401));
  };
  // Délai natif simulé : le test déclenche lui-même l'abandon, sans attendre en temps réel.
  const abandon = new AbortController(), delais = [];
  t.mock.method(AbortSignal, 'timeout', (ms) => { delais.push(ms); return abandon.signal; });
  const lecture = lireReponsePortail(CENTRE);
  await new Promise((r) => setImmediate(r));
  assert.deepEqual(vus, [CENTRE, '/admin/api/etat']);
  assert.ok(delais[0] > 0 && delais[0] <= 10_000, 'délai de quelques secondes');
  abandon.abort(new DOMException('Délai dépassé', 'TimeoutError'));
  assert.equal((await lecture).status, 401);
  assert.deepEqual(vus, [CENTRE, '/admin/api/etat'], 'pas de rejeu sans confirmation');
});

test('sans AbortSignal.timeout (ancien Safari), un minuteur borne la relecture d’état', async (t) => {
  const vus = [];
  const bloquee = etatBloque(vus);
  globalThis.fetch = (chemin, options) => {
    if (chemin === '/admin/api/etat') return bloquee(chemin, options);
    vus.push(chemin);
    return Promise.resolve(reponse(401));
  };
  const natif = AbortSignal.timeout;
  AbortSignal.timeout = undefined;
  t.after(() => { AbortSignal.timeout = natif; });
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const lecture = lireReponsePortail(CENTRE);
  await new Promise((r) => setImmediate(r));
  t.mock.timers.tick(10_000);
  assert.equal((await lecture).status, 401);
  assert.deepEqual(vus, [CENTRE, '/admin/api/etat']);
});
