import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { viaMemoire } from '../../../test/maison-http-memoire.mjs';
import { creerApplication } from '../../../test/serveur-fixture.mjs';

test('les relevés Wi-Fi détaillés exigent une vraie session et une lecture sans paramètre', async t => {
  const dossierDonnees = await mkdtemp(join(tmpdir(), 'freebox-wifi-'));
  const lectures = [];
  const app = creerApplication({
    modulesActifs: ['freebox'],
    env: { DEV: '1', AUTH_DESACTIVEE: '1' }, dossierDonnees, journal() {},
    sourcesPrivees: { lireFreeboxNative(cle) {
      lectures.push(cle);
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
  for (const chemin of [route, route + '/occupation']) {
    const avant = lectures.length;
    assert.equal((await viaMemoire(app.publique, chemin, { headers })).statut, 404);
    assert.equal((await viaMemoire(app.admin, chemin, { headers: { host } })).statut, 401);
    assert.equal((await viaMemoire(app.admin, chemin + '?id=1', { headers })).statut, 400);
    assert.equal(lectures.length, avant);
    const reponse = await viaMemoire(app.admin, chemin, { headers });
    assert.equal(reponse.statut, 200);
    assert.equal(reponse.entetes['cache-control'], 'no-store');
    assert.deepEqual(JSON.parse(reponse.corps), { cartes: [{ numero: 1 }] });
  }
  assert.deepEqual(lectures, ['wifi-app', 'wifi-occupation']);
});
