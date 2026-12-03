import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { creerApplication } from './serveur-fixture.mjs';

const PRIVEES = ['serveur', 'playstation', 'xbox', 'appletv'];

test('les nouvelles apps privées exigent une session et restent désactivables', async () => {
  const dossier = await mkdtemp(join(tmpdir(), 'apps-sources-acces-'));
  try {
    for (const desactivee of [null, 'freebox', ...PRIVEES]) {
      const app = creerApplication({ role: 'tout', dossierDonnees: dossier,
        modulesActifs: ['freebox', 'horloge', ...PRIVEES], env: { DEV: '1', MODULES_DESACTIVES: desactivee || '' }, journal() {} });
      await new Promise(ok => app.admin.listen(0, '127.0.0.1', ok));
      const origine = 'http://127.0.0.1:' + app.admin.address().port;
      const cookie = app.auth.nomCookie + '=' + app.auth.creerSession().jeton;
      try {
        for (const id of PRIVEES) {
          const url = origine + '/app/modules/' + id + '/' + id + '.js';
          assert.equal((await fetch(url)).status, id === desactivee ? 404 : 401, id);
          assert.equal((await fetch(url, { headers: { cookie } })).status, id === desactivee ? 404 : 200, id);
        }
        // L’app Réseau est fusionnée dans Freebox : plus de module séparé, mais la rubrique reste privée.
        assert.equal((await fetch(origine + '/app/modules/reseau/reseau.js', { headers: { cookie } })).status, 404);
        const rubrique = origine + '/app/modules/freebox/reseau.js';
        const freeboxActive = desactivee !== 'freebox';
        assert.equal((await fetch(rubrique)).status, freeboxActive ? 401 : 404);
        assert.equal((await fetch(rubrique, { headers: { cookie } })).status, freeboxActive ? 200 : 404);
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
