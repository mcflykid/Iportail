// Un visiteur ne voit jamais l’App Store : ni sur l’accueil public, ni dans le Dock, ni dans la recherche.
import './charger-interface.mjs';
import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { creerApplication } from './serveur-fixture.mjs';
import { definirModules } from '../web/public/modules-apps.js';
import { sectionsRecherche } from '../web/public/recherche.js';

async function ecouter(serveur) {
  await new Promise((ok) => serveur.listen(0, '127.0.0.1', ok));
  return 'http://127.0.0.1:' + serveur.address().port;
}
async function fermer(serveur) {
  serveur.closeAllConnections();
  await new Promise((ok) => serveur.close(ok));
}

test('la disposition et les modules publics ne contiennent pas l’App Store, avec ou sans session', async () => {
  const dossier = await mkdtemp(join(tmpdir(), 'appstore-visiteur-'));
  const prive = creerApplication({ role: 'tout', dossierDonnees: dossier, env: { DEV: '1' }, journal() {} });
  const publique = creerApplication({ role: 'public', dossierDonnees: dossier, env: {}, journal() {} });
  try {
    const admin = await ecouter(prive.admin);
    const vitrine = await ecouter(publique.publique);
    const cookie = prive.auth.nomCookie + '=' + prive.auth.creerSession().jeton;
    // Témoin : l’App Store est bien dans le Dock privé de cette installation.
    const complete = await (await fetch(admin + '/admin/api/disposition', { headers: { cookie } })).json();
    assert.deepEqual(complete.dock.slice(-2), ['appstore', 'reglages']);
    assert.ok(complete.pages.every((p) => p.elements.every((e) => e.id !== 'appstore')));
    assert.ok(complete.modulesActifs.includes('appstore'));
    const catalogue = '/admin/api/prive/catalogue-apps';
    assert.equal((await fetch(admin + catalogue)).status, 401);
    assert.equal((await fetch(vitrine + catalogue, { headers: { cookie } })).status, 404);
    const locale = await fetch(admin + '/admin/api/disposition');
    if (locale.ok) assert.equal((await locale.json()).dock.includes('appstore'), false);
    else assert.equal(locale.status, 401);
    const { csrf } = await (await fetch(admin + '/admin/api/etat', { headers: { cookie } })).json();
    const sansAppStore = { ...complete, dock: complete.dock.filter((id) => id !== 'appstore') };
    const entetes = { cookie, origin: admin, 'content-type': 'application/json' };
    const corps = { method: 'PUT', body: JSON.stringify(sansAppStore) };
    assert.equal((await fetch(admin + '/admin/api/disposition', { ...corps, headers: entetes })).status, 403);
    const sauvegarde = await fetch(admin + '/admin/api/disposition', { ...corps, headers: { ...entetes, 'x-csrf': csrf } });
    assert.equal(sauvegarde.status, 200);
    assert.deepEqual((await sauvegarde.json()).dock, complete.dock);
    for (const [origine, entetes] of [[admin, {}], [admin, { cookie }], [vitrine, {}], [vitrine, { cookie }]]) {
      const d = await (await fetch(origine + '/api/disposition', { headers: entetes })).json();
      assert.equal(JSON.stringify(d).includes('appstore'), false, origine + ' : accueil, Dock, apps et réglages publics');
      assert.equal(d.dock.includes('appstore'), false);
      const { modules } = await (await fetch(origine + '/api/modules', { headers: entetes })).json();
      assert.equal(JSON.stringify(modules).includes('appstore'), false, origine + ' : modules publics');
      // Le code de l’app n’est servi qu’à une vraie session sur l’instance d’administration.
      if (origine === vitrine || !entetes.cookie) {
        assert.equal((await fetch(origine + '/app/modules/appstore/appstore.js', { headers: entetes })).status >= 400, true, origine);
      }
    }
  } finally {
    await prive.arreterModules();
    await fermer(prive.admin);
    await fermer(publique.publique);
    await rm(dossier, { recursive: true, force: true });
  }
});

test('MODULES_DESACTIVES retire l’App Store du Dock d’une vraie session', async () => {
  const dossier = await mkdtemp(join(tmpdir(), 'appstore-desactive-'));
  const app = creerApplication({ role: 'tout', dossierDonnees: dossier,
    env: { DEV: '1', MODULES_DESACTIVES: 'appstore' }, journal() {} });
  try {
    const origine = await ecouter(app.admin);
    const cookie = app.auth.nomCookie + '=' + app.auth.creerSession().jeton;
    const rep = await fetch(origine + '/admin/api/disposition', { headers: { cookie } });
    assert.equal(rep.status, 200);
    const d = await rep.json();
    assert.equal(d.modulesActifs.includes('appstore'), false);
    assert.equal(d.dock.includes('appstore'), false);
    assert.equal(d.dock.at(-1), 'reglages');
  } finally {
    await app.arreterModules();
    await fermer(app.admin);
    await rm(dossier, { recursive: true, force: true });
  }
});

test('la recherche d’un visiteur ne propose pas l’App Store, même actif', () => {
  definirModules(['appstore', 'horloge', 'meteo']);
  const d = { apps: {}, pages: [], dock: ['reglages'], dossiers: {}, reglages: { recherche: { apps: true } } };
  const ids = (options) => sectionsRecherche(d, 'app store', options).apps.map((a) => a.id ?? a.systeme ?? a.label);
  assert.equal(JSON.stringify(sectionsRecherche(d, 'app store', { session: false })).includes('App Store'), false);
  assert.equal(JSON.stringify(sectionsRecherche(d, 'app store', { session: true, privees: false })).includes('App Store'), false);
  // Témoin : une session avec les pages privées affichées la trouve.
  assert.equal(JSON.stringify(sectionsRecherche(d, 'app store', { session: true, privees: true })).includes('App Store'), true, String(ids({ session: true, privees: true })));
  definirModules([]);
});
