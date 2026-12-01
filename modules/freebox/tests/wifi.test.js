import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { viaMemoire } from '../../../test/maison-http-memoire.mjs';
import { creerApplication } from '../../../test/serveur-fixture.mjs';

test('les relevés Wi-Fi détaillés exigent une vraie session et une lecture sans paramètre', async t => {
  const dossierDonnees = await mkdtemp(join(tmpdir(), 'freebox-wifi-'));
  let lectures = 0;
  const app = creerApplication({
    env: { DEV: '1', AUTH_DESACTIVEE: '1' }, dossierDonnees, journal() {},
    sourcesPrivees: { lireFreeboxNative(cle) {
      assert.equal(cle, 'wifi-app');
      lectures++;
      return { cartes: [{ numero: 1 }] };
    } },
  });
  t.after(async () => {
    await app.supervision.arreter();
    await app.arreterModules();
    await rm(dossierDonnees, { recursive: true, force: true });
  });
  const route = '/admin/api/prive/freebox/wifi';
  const host = 'localhost:8081';
  const session = app.auth.creerSession();
  const headers = { host, cookie: app.auth.nomCookie + '=' + session.jeton };
  assert.equal((await viaMemoire(app.publique, route, { headers })).statut, 404);
  assert.equal((await viaMemoire(app.admin, route, { headers: { host } })).statut, 401);
  assert.equal((await viaMemoire(app.admin, route + '?id=1', { headers })).statut, 400);
  assert.equal(lectures, 0);
  const reponse = await viaMemoire(app.admin, route, { headers });
  assert.equal(reponse.statut, 200);
  assert.equal(reponse.entetes['cache-control'], 'no-store');
  assert.deepEqual(JSON.parse(reponse.corps), { cartes: [{ numero: 1 }] });
  assert.equal(lectures, 1);
});
