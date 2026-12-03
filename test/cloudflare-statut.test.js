// Statut d'un tunnel Cloudflare en français (#569) : les valeurs connues sont traduites, une valeur inconnue reste telle quelle.
import assert from 'node:assert/strict';
import test from 'node:test';
import { statutEnFrancais } from '../web/public/widgets-services.js';

test('statut Cloudflare traduit, valeur inconnue conservée', () => {
  assert.equal(statutEnFrancais('Healthy'), 'Sain');
  assert.equal(statutEnFrancais('degraded'), 'Dégradé');
  assert.equal(statutEnFrancais('Down'), 'Hors service');
  assert.equal(statutEnFrancais('Inactive'), 'Inactif');
  assert.equal(statutEnFrancais('Reconnecting'), 'Reconnecting');
  assert.equal(statutEnFrancais(null), null);
});
