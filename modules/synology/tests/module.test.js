import test from 'node:test';
import assert from 'node:assert/strict';
import { creerModule } from '../module.mjs';

function reponse() {
  return {
    entetes: {},
    status: null,
    body: null,
    setHeader(nom, valeur) { this.entetes[nom.toLowerCase()] = valeur; },
    writeHead(status, entetes = {}) { this.status = status; Object.assign(this.entetes, Object.fromEntries(Object.entries(entetes).map(([k, v]) => [k.toLowerCase(), v]))); },
    end(body = '') { this.body = body; },
  };
}

test('la route DSM accepte uniquement son chemin dédié', () => {
  const module = creerModule({ env: { SYNOLOGY_DSM_URL: 'https://nas.example.test/' } });
  assert.equal(module.accepte('/admin/api/prive/synology/dsm'), true);
  assert.equal(module.accepte('/admin/api/prive/synology/dsm/'), false);
  assert.equal(module.accepte('/admin/api/prive/synology/autre'), false);
});

test('la route DSM redirige vers la cible HTTPS de configuration sans réutiliser la requête', async () => {
  const module = creerModule({ env: {
    SYNOLOGY_DSM_URL: 'https://nas.example.test:5001/webman/index.cgi',
    SYNOLOGY_URL: 'https://autre.example.test/',
  } });
  const res = reponse();
  await module.servir({ method: 'GET' }, res, new URL('https://portail.test/admin/api/prive/synology/dsm?next=https://evil.test'));
  assert.equal(res.status, 302);
  assert.equal(res.entetes.location, 'https://nas.example.test:5001/webman/index.cgi');
  assert.equal(res.entetes['cache-control'], 'private, no-store');
  assert.equal(res.body, '');
});

test('la route DSM accepte une cible HTTP uniquement sur un hôte local', async () => {
  const module = creerModule({ env: { SYNOLOGY_DSM_URL: 'http://127.0.0.1:5000/' } });
  const res = reponse();
  await module.servir({ method: 'GET' }, res, new URL('https://portail.test/admin/api/prive/synology/dsm'));
  assert.equal(res.status, 302);
  assert.equal(res.entetes.location, 'http://127.0.0.1:5000/');
});

test('la cible invalide ne devient jamais un redirect et le repli est vérifié indépendamment', async (t) => {
  for (const url of [
    'https://user:password@example.test/',
    'https://nas.example.test/?token=secret',
    'https://nas.example.test/#fragment',
    'http://nas.example.test/',
  ]) {
    await t.test(url.replace(/[^:]+:\/\//, 'scheme://'), async () => {
      const module = creerModule({ env: { SYNOLOGY_DSM_URL: url } });
      const res = reponse();
      await module.servir({ method: 'GET' }, res, new URL('https://portail.test/admin/api/prive/synology/dsm'));
      assert.equal(res.status, 503);
      assert.equal(res.entetes.location, undefined);
      assert.equal(res.body, '');
    });
  }

  const module = creerModule({ env: { SYNOLOGY_DSM_URL: 'http://public.example.test/', SYNOLOGY_URL: 'https://nas.example.test/' } });
  const res = reponse();
  await module.servir({ method: 'GET' }, res, new URL('https://portail.test/admin/api/prive/synology/dsm'));
  assert.equal(res.status, 302);
  assert.equal(res.entetes.location, 'https://nas.example.test/');
});

test('HEAD reste une redirection sans corps et les autres méthodes sont refusées', async () => {
  const module = creerModule({ env: { SYNOLOGY_DSM_URL: 'https://nas.example.test/' } });
  const head = reponse();
  await module.servir({ method: 'HEAD' }, head, new URL('https://portail.test/admin/api/prive/synology/dsm'));
  assert.equal(head.status, 302);
  assert.equal(head.body, '');
  const post = reponse();
  await module.servir({ method: 'POST' }, post, new URL('https://portail.test/admin/api/prive/synology/dsm'));
  assert.equal(post.status, 405);
});
