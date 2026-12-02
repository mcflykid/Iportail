import assert from 'node:assert/strict';
import test from 'node:test';
import { lireEntetes } from './entetes-http.mjs';

test('les bancs en mémoire gardent chaque Set-Cookie (session et appareil de confiance)', () => {
  const entetes = lireEntetes(['Content-Type: application/json', 'Set-Cookie: nexus_session=fictif; HttpOnly',
    'Set-Cookie: nexus_appareil=fictif; HttpOnly', 'Vary: Origin', 'vary: Cookie', 'ligne-invalide']);
  assert.equal(entetes['set-cookie'], 'nexus_session=fictif; HttpOnly\nnexus_appareil=fictif; HttpOnly');
  assert.equal(entetes['content-type'], 'application/json');
  assert.equal(entetes.vary, 'Origin, Cookie');
  assert.equal(Object.keys(entetes).length, 3);
});
