import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { viaMemoire } from '../../../test/maison-http-memoire.mjs';
import { creerApplication } from '../../../test/serveur-fixture.mjs';

test('la route Switch est privée et ne transmet que la période et le numéro validés', async t => {
  const dossierDonnees = await mkdtemp(join(tmpdir(), 'freebox-switch-'));
  const appels = [];
  const app = creerApplication({
    modulesActifs: ['freebox'],
    env: { DEV: '1', AUTH_DESACTIVEE: '1' }, dossierDonnees, journal() {},
    sourcesPrivees: { lireFreeboxNative(cle, options) {
      appels.push([cle, options]);
      return { ports: [] };
    } },
  });
  t.after(async () => {
    await app.supervision.arreter();
    await app.arreterModules();
    await rm(dossierDonnees, { recursive: true, force: true });
  });
  const route = '/admin/api/prive/freebox/switch';
  const host = 'localhost:8081';
  const session = app.auth.creerSession();
  const headers = { host, cookie: app.auth.nomCookie + '=' + session.jeton };
  assert.equal((await viaMemoire(app.publique, route, { headers })).statut, 404);
  assert.equal((await viaMemoire(app.admin, route, { headers: { host } })).statut, 401);
  for (const query of ['periode=annee', 'port=0', 'port=1&port=2', 'port=1%2Fstats', 'autre=1']) {
    assert.equal((await viaMemoire(app.admin, route + '?' + query, { headers })).statut, 400);
  }
  assert.equal(appels.length, 0);
  const rep = await viaMemoire(app.admin, route + '?periode=semaine&port=2', { headers });
  assert.equal(rep.statut, 200);
  assert.equal(rep.entetes['cache-control'], 'no-store');
  assert.deepEqual(appels, [['switch-app', { periode: 'semaine', port: 2 }]]);
});
