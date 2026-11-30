import assert from 'node:assert/strict';
import test from 'node:test';
import './charger-interface.mjs';

const { categoriser } = await import('../web/public/bibliotheque.js');

test('les apps natives rejoignent leur catégorie dans la bibliothèque', () => {
  const apps = Object.fromEntries([
    'systeme:serveur', 'systeme:reseau', 'systeme:playstation', 'systeme:xbox', 'systeme:appletv',
    'systeme:horloge', 'systeme:meteo', 'systeme:maison',
  ].map((id) => [id, { label: id }]));
  const groupes = categoriser(Object.entries(apps));
  const famille = Object.fromEntries(groupes.flatMap(({ nom, apps: membres }) => membres.map(([id]) => [id, nom])));
  for (const id of ['systeme:serveur', 'systeme:reseau', 'systeme:playstation', 'systeme:xbox', 'systeme:appletv']) {
    assert.equal(famille[id], 'Appareils', id);
  }
  assert.equal(famille['systeme:horloge'], 'Utilitaires');
  assert.equal(famille['systeme:meteo'], 'Utilitaires');
  assert.equal(famille['systeme:maison'], 'Maison');
});
