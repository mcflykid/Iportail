import test from 'node:test';
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { creerRoutage } from '../server/routage.js';
import { creerProprietaireRoute } from '../server/prive/modules.js';
import { repondreErreur } from '../server/securite.js';
import { viaMemoire } from './maison-http-memoire.mjs';

test('la route d’écriture du module n’est appelée qu’avec session déverrouillée, origine exacte et CSRF', async () => {
  const origine = 'https://portail.example', chemin = '/admin/api/prive/exemple/etat';
  let session, appels = 0;
  const modules = new Map([['exemple', { routes: ['/admin/api/prive/exemple/'], accepte: () => true,
    servir: (_req, res) => { appels++; res.writeHead(204); res.end(); } }]]);
  const routeur = creerRoutage({ modules, proprietaireRoute: creerProprietaireRoute(modules), hotesAdmin: [],
    auth: { session: () => session }, origineAdmin: () => origine, suivreReponsePrivee() {},
    refuserSessionVerrouillee: res => repondreErreur(res, 423), diagnostic: { evenement() {} } });
  const s = createServer(routeur.gestionnaire(true, false));
  const ecrire = (method, headers) => viaMemoire(s, chemin, { method, headers });
  const valides = { origin: origine, 'x-csrf': 'jeton-fictif' };
  // Un module à la fois public et privé garde la session obligatoire sur son préfixe privé.
  Object.assign(modules.get('exemple'), { portee: 'publique', acceptePublic: () => true,
    servirPublic(_req, res) { res.writeHead(200).end(); } });
  assert.equal((await ecrire('GET', {})).statut, 401);
  assert.equal((await ecrire('POST', valides)).statut, 401);
  session = { jeton: 'session-fictive', csrf: 'jeton-fictif', verrouillee: true };
  assert.equal((await ecrire('POST', valides)).statut, 423);
  session.verrouillee = false;
  for (const method of ['POST', 'PATCH', 'PUT', 'DELETE']) {
    assert.equal((await ecrire(method, { origin: origine })).statut, 403);
    assert.equal((await ecrire(method, { ...valides, origin: 'https://autre.example' })).statut, 403);
    assert.equal((await ecrire(method, valides)).statut, 204);
  }
  modules.delete('exemple');
  assert.equal((await ecrire('POST', valides)).statut, 404);
  assert.equal(appels, 4);
});

test('les anciennes sous-routes du lecteur sont servies par leur module après la barrière de session', async () => {
  const { creerRoutesContenus } = await import('../server/admin/routes-contenus.js');
  const proprietaire = 'exemple', prefixe = '/admin/api/prive/exemple';
  const traces = [];
  const m = { routes: [prefixe + '/'], servirApresBarriere(req, res, options) { traces.push(options); res.writeHead(204).end(); } };
  const modules = new Map([[proprietaire, m]]);
  const routes = creerRoutesContenus({ modules, proprietaireRoute: creerProprietaireRoute(modules) });
  const session = { jeton: 'exemple-fictif' };
  const s = createServer(async (req, res) => {
    await routes.apresBarriere({ req, res, chemin: req.url, parametres: new URLSearchParams(), s: session, sessionReelle: session });
    if (!res.headersSent) res.writeHead(404).end();
  });
  assert.equal((await viaMemoire(s, prefixe + '/lecture')).statut, 204);
  assert.equal((await viaMemoire(s, '/admin/api/prive/voisin/lecture')).statut, 404);
  assert.equal(traces.length, 1);
  assert.match(traces[0].sessionId, /^[a-f0-9]{64}$/);
  assert.equal(traces[0].chemin, prefixe + '/lecture');
  assert.equal(Object.values(traces[0]).includes(session.jeton), false);
});
