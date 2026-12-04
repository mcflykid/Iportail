import assert from 'node:assert/strict';
import test from 'node:test';
import { valider } from '../server/disposition.js';
import { dispositionVigilance } from './exemples/disposition-vigilance.mjs';

test('la disposition de la recette Vigilance Météo passe la validation stricte', async () => {
  const disposition = await dispositionVigilance();
  const validee = valider(disposition);
  assert.ok(validee.ok, validee.erreurs?.join(' | '));

  disposition.widgets['meteo-petit'].config.variante = 'actuel';
  const historique = valider(disposition);
  assert.equal(historique.ok, false);
  assert.match(historique.erreurs.join(' | '), /meteo-petit/);
});
