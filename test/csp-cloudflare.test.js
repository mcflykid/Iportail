import assert from 'node:assert/strict';
import { once } from 'node:events';
import { mkdtemp, rm } from 'node:fs/promises';
import { request } from 'node:http';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { CSP } from '../server/securite.js';
import { creerApplication } from './serveur-fixture.mjs';

const HOTE = 'iportail.example.test';

async function ouvrir(t, env) {
  const dossierDonnees = await mkdtemp(join(tmpdir(), 'iportail-csp-'));
  const app = creerApplication({ env, dossierDonnees, sources: {}, journal() {} });
  const serveur = app.publique ?? app.admin;
  serveur.listen(0, '127.0.0.1');
  await once(serveur, 'listening');
  t.after(async () => {
    await new Promise(resolve => serveur.close(resolve));
    await app.supervision?.arreter();
    await rm(dossierDonnees, { recursive: true, force: true });
  });
  return (path, { host = HOTE, method = 'GET', headers = {} } = {}) => new Promise((resolve, reject) => {
    const req = request({ host: '127.0.0.1', port: serveur.address().port, path, method, headers: { host, ...headers } }, res => {
      res.setEncoding('utf8');
      let corps = '';
      res.on('data', bloc => { corps += bloc; });
      res.on('end', () => resolve({ statut: res.statusCode, entetes: res.headers, corps }));
      res.on('error', reject);
    });
    req.on('error', reject);
    req.end();
  });
}

function verifierNonce(reponse, politique = CSP) {
  assert.equal(reponse.statut, 200);
  const csp = reponse.entetes['content-security-policy'];
  const nonce = /'nonce-([A-Za-z0-9+/]{22}==)'/.exec(csp)?.[1];
  assert.ok(nonce);
  assert.equal(csp.replace(` 'nonce-${nonce}'`, ''), politique);
  assert.equal(reponse.entetes['cache-control'], 'private, no-store');
  assert.equal(reponse.entetes.etag, undefined);
  assert.equal(reponse.entetes['reporting-endpoints'], undefined);
  assert.doesNotMatch(reponse.corps, /\bnonce=|cloudflareinsights\.com/);
  return nonce;
}

test('JSD reste désactivé par défaut et conserve la revalidation HTML', async t => {
  const lire = await ouvrir(t, { ROLE: 'public' });
  const page = await lire('/');
  assert.equal(page.entetes['content-security-policy'], CSP);
  assert.ok(page.entetes.etag);
  const revalidee = await lire('/', { headers: { 'if-none-match': page.entetes.etag } });
  assert.equal(revalidee.statut, 304);
});

test('JSD applique un nonce frais uniquement au HTML servi sur l’hôte prévu', async t => {
  const lire = await ouvrir(t, { ROLE: 'public', CLOUDFLARE_JSD_HOST: HOTE });
  const autre = await lire('/', { host: `autre.${HOTE}`, headers: { 'x-forwarded-host': HOTE } });
  assert.equal(autre.entetes['content-security-policy'], CSP);
  assert.ok(autre.entetes.etag);
  const page = await lire('/', { host: HOTE.toUpperCase(), headers: { 'if-none-match': autre.entetes.etag } });
  const nonce = verifierNonce(page);
  assert.equal(page.corps, autre.corps);
  const head = await lire('/', { method: 'HEAD' });
  assert.equal(head.corps, '');
  assert.equal(head.entetes['content-length'], page.entetes['content-length']);
  assert.equal(new Set([nonce, verifierNonce(head), verifierNonce(await lire('/'))]).size, 3);

  const script = await lire('/app/widgets.js');
  assert.equal(script.entetes['content-security-policy'], CSP);
  assert.equal((await lire('/app/widgets.js', { headers: { 'if-none-match': script.entetes.etag } })).statut, 304);
  assert.equal((await lire('/api/disposition')).entetes['content-security-policy'], CSP);
});

test('JSD conserve les directives média et cadrage propres à l’accueil du rôle unique', async t => {
  const lire = await ouvrir(t, { ROLE: 'unique', DEV: '1', CLOUDFLARE_JSD_HOST: HOTE });
  verifierNonce(await lire('/'), CSP.replace("media-src 'self'", "media-src 'self' blob:") + "; frame-src 'self'");
  verifierNonce(await lire('/admin/'));
});
