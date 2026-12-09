import assert from 'node:assert/strict';
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import test from 'node:test';
import './charger-interface.mjs';

const { categoriser, CATEGORIES_NATIVES } = await import('../web/public/bibliotheque.js');

const racine = new URL('../', import.meta.url);
const manifestes = ['modules', 'distribution'].flatMap((dossier) => readdirSync(new URL(dossier + '/', racine))
  .map((id) => new URL(`${dossier}/${id}/manifest.json`, racine)).filter((url) => existsSync(url))
  .map((url) => JSON.parse(readFileSync(url, 'utf8'))));

test('chaque app native rejoint la catégorie de son manifeste dans la bibliothèque', () => {
  const groupes = categoriser(manifestes.map((m) => ['systeme:' + m.id, { label: m.id }]));
  const famille = Object.fromEntries(groupes.flatMap(({ nom, apps }) => apps.map(([id]) => [id, nom])));
  for (const m of manifestes) assert.equal(famille['systeme:' + m.id], m.categorie, m.id);
  // La table recopiée ne garde aucune app disparue (Réglages n’a pas de manifeste).
  const connus = new Set([...manifestes.map((m) => m.id), 'reglages']);
  assert.deepEqual(Object.values(CATEGORIES_NATIVES).flat().filter((id) => !connus.has(id)), []);
});

test('les services externes et les inconnus gardent un rangement', () => {
  const groupes = categoriser(['plex', 'sonarr', 'synology', 'inconnu'].map((id) => [id, { label: id }]));
  assert.deepEqual(groupes.map((g) => g.nom), ['Appareils', 'Jeux et médias', 'Automatisation', 'Autres']);
});
