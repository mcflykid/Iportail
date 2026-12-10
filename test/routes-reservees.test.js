import { test } from 'node:test';
import assert from 'node:assert/strict';
import { join } from 'node:path';
import { lireManifestesModules, creerProprietaireRoute } from '../server/prive/modules.js';
import { ROUTES_RESERVEES, manifestesReserves } from '../server/prive/routes-reservees.js';

const racine = join(import.meta.dirname, '..', 'modules');

test('la liste des routes réservées suit exactement les manifestes livrés', () => {
  const attendu = Object.fromEntries([...lireManifestesModules(racine)]
    .filter(([, meta]) => meta.routes?.length).map(([id, meta]) => [id, meta.routes]));
  assert.deepEqual(Object.fromEntries(Object.entries(ROUTES_RESERVEES)), attendu);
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
