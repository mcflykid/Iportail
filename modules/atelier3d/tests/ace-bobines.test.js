import { test } from 'node:test';
import assert from 'node:assert/strict';
import { ACTIONS_SECHAGE } from '../portail/libelles-atelier.js';
import { PRESETS_SECHAGE_ACE } from '../portail/profils-ace.js';
import { ECRITURES, LECTURES, PRE } from '../contrat-routes.mjs';

test('réglages ACE protégés comme lecture privée et écriture administrateur', () => {
  assert.ok(LECTURES.has(PRE + 'ace/reglages'));
  assert.ok(ECRITURES.has(PRE + 'ace/reglages/modifier'));
  assert.ok(PRESETS_SECHAGE_ACE.standard);
  assert.deepEqual(PRESETS_SECHAGE_ACE.court, { nom: 'Court · 45 °C · 30 min', temperature: 45, duree: 30 });
  assert.deepEqual(PRESETS_SECHAGE_ACE.standard, { nom: 'Standard · 45 °C · 60 min', temperature: 45, duree: 60 });
  for (const action of ['secher', 'arreter-sechage']) {
    assert.equal(ACTIONS_SECHAGE[action].question, undefined, 'aucune confirmation pour le séchage');
    assert.equal(ACTIONS_SECHAGE[action].confirmer, undefined);
  }
});
