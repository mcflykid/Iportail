import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { genererIndexRoutesReservees, lireRoutesReservees } from '../outils/generer-routes-reservees.mjs';
import { lireManifestesModules, creerProprietaireRoute } from '../server/prive/modules.js';
import { ROUTES_RESERVEES, manifestesReserves } from '../server/prive/routes-reservees.js';

const racine = join(import.meta.dirname, '..', 'modules');

test('la liste des routes réservées suit exactement les manifestes livrés', () => {
  const attendu = Object.fromEntries([...lireManifestesModules(racine)]
    .filter(([, meta]) => meta.routes?.length).map(([id, meta]) => [id, meta.routes]));
  assert.deepEqual(Object.fromEntries(Object.entries(ROUTES_RESERVEES)), attendu);
});

test('l’index local est reproductible depuis les manifestes avant le retrait des apps', () => {
  assert.deepEqual(lireRoutesReservees(racine), ROUTES_RESERVEES);
  assert.match(genererIndexRoutesReservees(racine), /export const manifestesReserves/);

  const dockerfile = readFileSync(join(import.meta.dirname, '..', 'Dockerfile'), 'utf8');
  const index = dockerfile.indexOf('RUN node /selection/outils/generer-routes-reservees.mjs');
  const selection = dockerfile.indexOf('&& sh /selection/selectionner-modules-image.sh');
  assert.ok(index >= 0 && selection > index, 'l’index est généré avant de retirer des dossiers d’apps');
});

test('une route servie par le socle garde son app propriétaire quand le dossier de l’app est retiré', () => {
  // Construction sans modules/freebox : aucun manifeste Freebox lu sur le disque.
  const sansFreebox = new Map([...lireManifestesModules(racine)].filter(([id]) => id !== 'freebox'));
  const proprietaire = creerProprietaireRoute(manifestesReserves(), sansFreebox);
  assert.equal(proprietaire('/admin/api/prive/freebox/wifi'), 'freebox');
  assert.equal(proprietaire('/admin/api/prive/freebox/wifi/occupation'), 'freebox');
  assert.equal(proprietaire('/admin/api/prive/maison/activite'), 'maison');
  assert.equal(proprietaire('/admin/api/prive/meteo'), null);
});

test('l’index reconnaît les préfixes unitaires du contrat et refuse les espaces du socle', t => {
  const d = mkdtempSync(join(tmpdir(), 'index-modules-'));
  t.after(() => rmSync(d, { recursive: true, force: true }));
  mkdirSync(join(d, 'exemple'));
  const ecrire = routes => writeFileSync(join(d, 'exemple/manifest.json'), JSON.stringify({ id: 'exemple', routes }));
  ecrire('/admin/api/prive/exemple/');
  assert.deepEqual(lireRoutesReservees(d), { exemple: ['/admin/api/prive/exemple/'] });
  for (const chemin of ['/admin/api', '/admin/api/etat', '/api/disposition', '/api/modules/exemple', '/health']) {
    ecrire([chemin]);
    assert.throws(() => lireRoutesReservees(d), chemin);
  }
  ecrire(['/api/exemple']);
  assert.deepEqual(lireRoutesReservees(d), { exemple: ['/api/exemple'] });

});

test('une route réservée par deux propriétaires reste fermée et ne peut pas entrer dans un index livré', t => {
  const d = mkdtempSync(join(tmpdir(), 'collision-routes-')); t.after(() => rmSync(d, { recursive: true, force: true }));
  for (const id of ['alpha', 'beta']) {
    mkdirSync(join(d, id));
    writeFileSync(join(d, id, 'manifest.json'), JSON.stringify({ id, portee: 'privee', contrat: 1, routes: ['/admin/api/prive/partage-test/'] }));
  }
  assert.throws(() => lireRoutesReservees(d));
  const modules = lireManifestesModules(d);
  const proprio = creerProprietaireRoute(modules, modules)('/admin/api/prive/partage-test/lire');
  assert.ok(proprio && !modules.has(proprio));
});
