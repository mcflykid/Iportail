import assert from 'node:assert/strict';
import test from 'node:test';
import { readFileSync } from 'node:fs';
import { FAMILLES_SUPERVISION, projectionPublique, valider } from '../server/disposition.js';

test('les nouvelles familles ont des alias indépendants, bornés et réservés aux réglages privés', () => {
  const disposition = JSON.parse(readFileSync(new URL('./exemples/catalogue.json', import.meta.url), 'utf8'));
  const familles = ['vpn', 'synology', 'montages', 'misesajour', 'maintenance', 'memoire', 'espace', 'conteneurs', 'systemd', 'bilan08', 'bilan21'];
  assert.ok(familles.every((id) => typeof FAMILLES_SUPERVISION[id] === 'string'));
  const alias = familles.map((id) => 'salon-' + id);
  disposition.reglages.supervision = Object.fromEntries(familles.map((id, i) => [id, { active: true, alias: alias[i] }]));
  const configuration = valider(disposition, { aliasSupervision: alias });
  assert.equal(configuration.ok, true, configuration.erreurs?.join(', '));
  for (const id of familles) assert.deepEqual(configuration.disposition.reglages.supervision[id], disposition.reglages.supervision[id]);
  assert.equal(projectionPublique(configuration.disposition).reglages.supervision, undefined);
  disposition.reglages.supervision.montages.alias = 'https://example.test';
  assert.equal(valider(disposition, { aliasSupervision: alias }).ok, false);
});
