import test from 'node:test';
import assert from 'node:assert/strict';
import { creerSourcesPrivees } from '../server/prive/sources/index.js';
import { presenterAppareil } from '../server/prive/sources/appareils-riches.js';

test('les cartes privées offrent un aperçu borné en démonstration', async () => {
  const sources = creerSourcesPrivees({ env: {} });
  for (const nom of ['imprimante', 'xbox', 'playstation', 'appletv', 'freebox']) {
    const carte = await sources.lire('service', nom);
    assert.equal(carte.demo, true);
    assert.ok(carte.valeurs.length > 0 && carte.valeurs.length <= (nom === 'freebox' ? 11 : 8));
    assert.ok(carte.valeurs.every(({ libelle }) => libelle.length <= 40));
    assert.ok(Array.isArray(carte.limites));
    if (nom === 'xbox' || nom === 'playstation') assert.ok(carte.valeurs.some(({ libelle }) => libelle === 'En cours'));
  }
});

test('les informations de connexion et les valeurs absentes restent hors de la carte', () => {
  const lignes = [['Encre N.', '—'], ['Encre coul', null], ['Adresse', 'Serveur 192.0.2.5'],
    ['IPv6', '[2001:db8::5]'], ['Compte', 'valeur-factice-confidentielle'], ['État', 'Au repos']];
  const presentation = presenterAppareil('imprimante', lignes, ['valeur-factice-confidentielle']);
  assert.equal(presentation.limites.length, 2);
  assert.deepEqual(presentation.valeurs, [['État', 'Au repos', undefined]]);
});
