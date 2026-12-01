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
    // Témoin : l’App Store est bien posé sur une page privée de cette installation.
    const complete = await (await fetch(admin + '/admin/api/disposition', { headers: { cookie } })).json();
    assert.ok(complete.pages.some((p) => p.prive && p.elements.some((e) => e.id === 'appstore')), 'témoin : App Store posé en privé');
    assert.ok(complete.modulesActifs.includes('appstore'));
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
