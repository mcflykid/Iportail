import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { creerApplication } from './serveur-fixture.mjs';

const PRIVEES = ['serveur', 'reseau', 'playstation', 'xbox', 'appletv'];

test('les nouvelles apps privées exigent une session et restent désactivables', async () => {
  const dossier = await mkdtemp(join(tmpdir(), 'apps-sources-acces-'));
  try {
    for (const desactivee of [null, ...PRIVEES]) {
      const app = creerApplication({ role: 'tout', dossierDonnees: dossier,
        env: { DEV: '1', MODULES_DESACTIVES: desactivee || '' }, journal() {} });
      await new Promise(ok => app.admin.listen(0, '127.0.0.1', ok));
      const origine = 'http://127.0.0.1:' + app.admin.address().port;
      const cookie = app.auth.nomCookie + '=' + app.auth.creerSession().jeton;
      try {
        for (const id of PRIVEES) {
          const url = origine + '/app/modules/' + id + '/' + id + '.js';
          assert.equal((await fetch(url)).status, id === desactivee ? 404 : 401, id);
          assert.equal((await fetch(url, { headers: { cookie } })).status, id === desactivee ? 404 : 200, id);
        }
        for (const id of ['meteo', 'horloge']) {
          assert.equal((await fetch(origine + '/app/modules/' + id + '/' + id + '.js')).status, 200, id);
        }
      } finally {
        await app.arreterModules();
        app.admin.closeAllConnections();
        await new Promise(ok => app.admin.close(ok));
      }
    }
  } finally { await rm(dossier, { recursive: true, force: true }); }
});
