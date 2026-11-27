import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { valider } from '../server/disposition.js';

// Régression du 24 novembre 2026 : CPU, mémoire et réseau proposent le format Petit (2×2) dans l'éditeur ;
// le serveur le refusait à l'enregistrement (« taille de widget de supervision invalide »).
const defaut = () => JSON.parse(readFileSync(new URL('./exemples/catalogue.json', import.meta.url), 'utf8'));

function accepte(type, w, h) {
  const d = defaut();
  d.widgets['stats-test'] = { type, label: 'Graphique test', config: { fenetre: '24h' } };
  d.pages.push({ prive: true, elements: [{ type: 'widget', id: 'stats-test', col: 0, lig: 0, w, h }] });
  return valider(d).ok;
}

test('CPU, mémoire et réseau acceptent 2×2, 4×2 et 4×4', () => {
  for (const type of ['prive-stats-cpu', 'prive-stats-memoire', 'prive-stats-reseau']) {
    for (const [w, h] of [[2, 2], [4, 2], [4, 4]]) assert.equal(accepte(type, w, h), true, `${type} ${w}×${h}`);
    assert.equal(accepte(type, 2, 4), false, `${type} 2×4 reste refusé`);
    assert.equal(accepte(type, 4, 6), false, `${type} 4×6 reste refusé`);
  }
});

test('les autres widgets de supervision refusent toujours le format Petit', () => {
  for (const type of ['prive-stats-disques', 'prive-stats-temperatures', 'prive-stats-freebox', 'prive-stats-buse']) {
    assert.equal(accepte(type, 2, 2), false, `${type} 2×2`);
  }
});
