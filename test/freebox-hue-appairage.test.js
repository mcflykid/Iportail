// Routes d'autorisation Freebox et d'appairage Hue : session réelle, origine exacte, CSRF, aucun secret dans les réponses.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { once } from 'node:events';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Readable, Writable } from 'node:stream';
import { creerApplication } from './serveur-fixture.mjs';

const JETON = 'jeton-freebox-fictif-0123456789';
const FREEBOX = 'http://192.0.2.10';

async function requete(serveur, chemin, { cookie, csrf, origin, methode = 'POST' } = {}) {
  const req = Readable.from(methode === 'GET' ? [] : [Buffer.from('{}')]);
  Object.assign(req, { url: '/admin/api/prive/' + chemin, method: methode,
    headers: { host: 'localhost', cookie, origin, 'x-csrf': csrf, 'content-type': 'application/json' },
    socket: { remoteAddress: '127.0.0.1' } });
  const morceaux = [];
  const res = new Writable({ write(bloc, _, fin) { morceaux.push(bloc); fin(); } });
  const enTetes = {};
  res.setHeader = (nom, valeur) => { enTetes[nom] = valeur; };
  res.writeHead = (statut, entetes) => Object.assign(res, { statut, entetes: { ...enTetes, ...entetes }, headersSent: true });
  const fin = once(res, 'finish');
  await serveur.listeners('request')[0](req, res);
  await fin;
  return { statut: res.statut, texte: Buffer.concat(morceaux).toString() };
}

const session = (app) => {
  const { jeton } = app.auth.creerSession();
  const cookie = app.auth.nomCookie + '=' + jeton;
  return { cookie, csrf: app.auth.session({ headers: { cookie } }).csrf, origin: 'http://localhost' };
};

async function demarrer(t, env, options = {}) {
  const dossierDonnees = await mkdtemp(join(tmpdir(), 'freebox-hue-'));
  const app = creerApplication({ dossierDonnees, env: { ROLE: 'unique', ...env }, sources: {}, journal: () => {}, ...options });
  t.after(async () => { app.arreterCamera?.(); await rm(dossierDonnees, { recursive: true, force: true }); });
  return app;
}

for (const chemin of ['freebox/autoriser', 'hue/appairer']) {
  test(chemin + ' : refus sans session, sans origine, avec une mauvaise origine et sans jeton CSRF', async (t) => {
    const app = await demarrer(t, { FREEBOX_URL: FREEBOX, HUE_URL: 'https://192.0.2.19' },
      { appelerSourcesPrivees: async () => assert.fail('aucun appel sortant ne doit partir') });
    const alice = session(app);
    assert.ok([401, 403].includes((await requete(app.admin, chemin)).statut), 'sans session');
    assert.equal((await requete(app.admin, chemin, { origin: 'http://localhost', csrf: 'essai' })).statut, 401, 'origine valide mais sans session');
    assert.equal((await requete(app.admin, chemin, { ...alice, origin: undefined })).statut, 403, 'origine exigée');
    assert.equal((await requete(app.admin, chemin, { ...alice, origin: 'http://autre.invalid' })).statut, 403, 'mauvaise origine');
    assert.equal((await requete(app.admin, chemin, { ...alice, csrf: 'faux' })).statut, 403, 'mauvais CSRF');
    assert.equal((await requete(app.admin, chemin, { ...alice, csrf: undefined })).statut, 403, 'CSRF absent');
    assert.ok((await requete(app.admin, chemin, { ...alice, methode: 'GET' })).statut >= 400, 'GET refusé');
  });
}

test('Freebox : adresse absente → 400 explicite', async (t) => {
  const app = await demarrer(t, {});
  assert.equal((await requete(app.admin, 'freebox/autoriser', session(app))).statut, 400);
});

test('Hue : adresse absente → 400 explicite', async (t) => {
  const app = await demarrer(t, {});
  assert.equal((await requete(app.admin, 'hue/appairer', session(app))).statut, 400);
});

test('Freebox : attente puis accord, jeton écrit dans le coffre et jamais renvoyé', async (t) => {
  let suivis = 0;
  const app = await demarrer(t, { FREEBOX_URL: FREEBOX }, {
    appelerSourcesPrivees: async (url) => {
      if (url.pathname === '/api_version') return Response.json({ api_version: '8.0' });
      if (url.pathname.endsWith('/login/authorize/')) return Response.json({ success: true, result: { track_id: 7, app_token: JETON } });
      suivis++;
      return Response.json({ success: true, result: { status: suivis < 2 ? 'pending' : 'granted' } });
    },
  });
  const alice = session(app);
  const reponses = [];
  for (let i = 0; i < 3; i++) reponses.push(await requete(app.admin, 'freebox/autoriser', alice));
  assert.deepEqual(reponses.map((r) => JSON.parse(r.texte)), [{ etat: 'attente' }, { etat: 'attente' }, { etat: 'accorde' }]);
  for (const r of reponses) assert.ok(!r.texte.includes(JETON), 'aucun jeton dans la réponse');
});

test('chaque route d’autorisation ou d’appairage a un parcours dans l’interface (#755)', async () => {
  const { readFile } = await import('node:fs/promises');
  const lire = (chemin) => readFile(new URL('../' + chemin, import.meta.url), 'utf8');
  const [autorisation, freebox, appairage, reglages] = await Promise.all(['modules/freebox/portail/autorisation.js',
    'modules/freebox/portail/freebox.js', 'modules/maison/portail/hue-appairage.js', 'modules/maison/portail/maison-reglages.js'].map(lire));
  assert.match(autorisation, /prive\/freebox\/autoriser/);
  assert.match(freebox, /vueAutorisation\(/);
  assert.match(appairage, /prive\/hue\/appairer/);
  assert.match(reglages, /import\('\.\/hue-appairage\.js'\)/);
});
