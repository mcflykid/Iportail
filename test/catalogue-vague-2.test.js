import assert from 'node:assert/strict';
import test from 'node:test';
import { definitions } from '../server/catalogue/definitions.js';
import { validerDefinition } from '../server/catalogue/validation.js';

test('le catalogue conserve les six définitions prévues après le retrait', () => {
  assert.deepEqual(definitions.map(({ id }) => id).sort(),
    ['healthchecks', 'posterizarr', 'prowlarr', 'radarr', 'seerr', 'sonarr']);
});

test('les nouvelles définitions ne peuvent plus utiliser le lecteur RPC retiré', () => {
  assert.throws(() => validerDefinition({ ...definitions[0], connexion: { type: 'lecteur-integre' } }),
    /connexion non prise en charge/);
});
