import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { creerApplication } from './serveur-fixture.mjs';
import { viaMemoire } from './maison-http-memoire.mjs';

test('les anciennes routes d’aperçu sont retirées et les visiteurs gardent la vue publique', async (t) => {
  const dossier = await mkdtemp(join(tmpdir(), 'iportail-apercu-'));
  const app = creerApplication({ dossierDonnees: dossier, env: { DEV: '1' }, journal() {} });
  t.after(async () => {
    await app.arreterModules();
    await rm(dossier, { recursive: true, force: true });
  });
  const session = app.auth.creerSession();
  const cookie = app.auth.nomCookie + '=' + session.jeton;
  const { csrf } = JSON.parse((await viaMemoire(app.admin, '/admin/api/etat', { headers: { cookie } })).corps);
  const original = structuredClone(app.stockage.lire());
  const brouillon = await viaMemoire(app.admin, '/admin/api/disposition/apercu-visiteur', {
    method: 'POST',
    headers: { host: '127.0.0.1:18081', 'Content-Type': 'application/json', origin: 'http://127.0.0.1:18081', cookie, 'X-CSRF': csrf },
    body: JSON.stringify(original),
  });
  assert.equal(brouillon.statut, 404);
  assert.deepEqual(app.stockage.lire(), original);
  for (const extension of ['html', 'js']) {
    const chemin = '/admin/app/apercu-visiteur.' + extension;
    assert.equal((await viaMemoire(app.admin, chemin, { headers: { cookie } })).statut, 404);
    assert.equal((await viaMemoire(app.publique, chemin)).statut, 404);
  }

  const accueil = await viaMemoire(app.publique, '/');
  assert.equal(accueil.statut, 200);
  assert.match(accueil.entetes['content-security-policy'], /frame-ancestors 'none'/);
  assert.doesNotMatch(accueil.entetes['content-security-policy'], /frame-src/);
  const disposition = '/api/disposition';
  const publicSans = await viaMemoire(app.publique, disposition);
  assert.equal(publicSans.statut, 200);
  const publique = JSON.parse(publicSans.corps);
  assert.ok(publique.pages.length > 0 && publique.pages.every((page) => !page.prive));
  for (const serveur of [app.publique, app.admin]) {
    const publicAvec = await viaMemoire(serveur, disposition, { headers: { cookie } });
    assert.equal(publicAvec.statut, 200);
    assert.deepEqual(JSON.parse(publicAvec.corps), publique);
  }
});
