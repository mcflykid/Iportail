// App Store : app privée de la bibliothèque, ressources réservées à une vraie session, retirable sans casser les autres apps.
import test from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import { mkdtemp, rm } from 'node:fs/promises';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { fileURLToPath } from 'node:url';
import { creerApplication } from '../../../test/serveur-fixture.mjs';
import { APPS_SOURCES } from '../../../web/public/apps-sources-modele.js';
import { ICONES_SYSTEME, cheminIconeSysteme } from '../../../web/public/icones-apps.js';

const racine = fileURLToPath(new URL('../../../', import.meta.url));
const lire = (chemin) => readFileSync(join(racine, chemin), 'utf8');

test('le manifeste déclare une app privée qui exige une vraie session', () => {
  const m = JSON.parse(lire('modules/appstore/manifest.json'));
  assert.equal(m.id, 'appstore');
  assert.equal(m.nom, 'App Store');
  assert.equal(m.portee, 'privee');
  assert.equal(m.sessionReelle, true);
  assert.notEqual(m.indispensable, true, 'le module reste désactivable');
});

test('l’App Store a sa place dans la bibliothèque et son icône dans la famille Iportail', () => {
  assert.equal(APPS_SOURCES.appstore?.label, 'App Store');
  assert.notEqual(APPS_SOURCES.appstore.publique, true);
  assert.ok(APPS_SOURCES.appstore.chemins.length > 0, 'tracé de secours');
  assert.equal(ICONES_SYSTEME.appstore, 'apps');
  for (const sombre of [false, true]) {
    assert.ok(existsSync(join(racine, cheminIconeSysteme('appstore', sombre).slice(1))), 'PNG 180 ' + sombre);
    assert.ok(existsSync(join(racine, `assets/icons-v2/apps/appstore${sombre ? '-sombre' : ''}.png`)), 'PNG 1024 ' + sombre);
  }
  // Dessin original : aucune pomme, aucun « A » stylisé emprunté.
  for (const theme of ['clair', 'sombre']) {
    const svg = lire(`outils/icones/sources-natives/appstore-${theme}.svg`);
    assert.match(svg, /viewBox="0 0 1024 1024"/);
    assert.doesNotMatch(svg, /apple/i);
  }
});

test('l’interface réutilise le catalogue de Réglages au lieu de le dupliquer', () => {
  const js = lire('modules/appstore/portail/appstore.js');
  assert.match(js, /from '\/admin\/app\/catalogue-apps\.js'/);
  assert.match(js, /creerCatalogue\(/);
  assert.doesNotMatch(js, /prive\/catalogue-apps\//, 'les opérations passent par le catalogue partagé');
  assert.match(js, /export function ouvrirApp/);
});

test('les ressources de l’App Store exigent une vraie session et l’app reste retirable', async () => {
  const dossier = await mkdtemp(join(tmpdir(), 'appstore-acces-'));
  try {
    for (const desactivee of ['', 'appstore']) {
      const app = creerApplication({ role: 'tout', dossierDonnees: dossier,
        modulesActifs: ['appstore', 'horloge', 'synology'], env: { DEV: '1', MODULES_DESACTIVES: desactivee }, journal() {} });
      await new Promise((ok) => app.admin.listen(0, '127.0.0.1', ok));
      const origine = 'http://127.0.0.1:' + app.admin.address().port;
      const cookie = app.auth.nomCookie + '=' + app.auth.creerSession().jeton;
      const absent = desactivee === 'appstore';
      try {
        for (const fichier of ['appstore.js', 'appstore.css']) {
          const url = origine + '/app/modules/appstore/' + fichier;
          // Le mode local sans mot de passe (DEV) ne suffit pas : sessionReelle l’exige.
          assert.equal((await fetch(url)).status, absent ? 404 : 401, fichier);
          assert.equal((await fetch(url, { headers: { cookie } })).status, absent ? 404 : 200, fichier);
          assert.equal((await fetch(url, { method: 'POST', headers: { cookie } })).status, 404, 'écriture refusée');
        }
        const disposition = await (await fetch(origine + '/admin/api/disposition', { headers: { cookie } })).json();
        assert.equal(disposition.modulesActifs.includes('appstore'), !absent);
        // Les autres apps continuent de répondre.
        assert.equal((await fetch(origine + '/app/modules/horloge/horloge.js')).status, 200);
        assert.equal((await fetch(origine + '/app/modules/synology/synology.js', { headers: { cookie } })).status, 200);
        // Le catalogue reste servi par le socle, même sans l’App Store, et toujours protégé.
        assert.equal((await fetch(origine + '/admin/api/prive/catalogue-apps')).status, 401);
        assert.equal((await fetch(origine + '/admin/api/prive/catalogue-apps', { headers: { cookie } })).status, 200);
      } finally {
        await app.arreterModules();
        app.admin.closeAllConnections();
        await new Promise((ok) => app.admin.close(ok));
      }
    }
  } finally { await rm(dossier, { recursive: true, force: true }); }
});

test('le rôle public ne sert pas l’App Store', async () => {
  const dossier = await mkdtemp(join(tmpdir(), 'appstore-public-'));
  const app = creerApplication({ role: 'public', dossierDonnees: dossier, env: {}, journal() {} });
  const serveur = app.publique;
  await new Promise((ok) => serveur.listen(0, '127.0.0.1', ok));
  try {
    const origine = 'http://127.0.0.1:' + serveur.address().port;
    assert.equal((await fetch(origine + '/app/modules/appstore/appstore.js')).status, 404);
  } finally {
    await app.arreterModules?.();
    serveur.closeAllConnections();
    await new Promise((ok) => serveur.close(ok));
    await rm(dossier, { recursive: true, force: true });
  }
});

test('Réglages > Apps garde un lien vers l’App Store, seulement quand il est actif', () => {
  const js = lire('web/admin/fenetre-reglages.js');
  assert.match(js, /moduleDisponible\('appstore'\) \? groupe\(/);
  assert.match(js, /new CustomEvent\('ouvrir-app-systeme', \{ detail: \{ id: 'appstore' \} \}\)/);
});
