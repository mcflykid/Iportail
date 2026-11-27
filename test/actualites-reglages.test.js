import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';

test('les abonnements reprennent les briques de Réglages et la confirmation native', () => {
  const code = readFileSync(new URL('../modules/actualites/portail/actualites-gestion.js', import.meta.url), 'utf8');
  assert.match(code, /from ['"][^'"]*composants-ios\.js['"]/);
  assert.match(code, /el\('dialog'/);
  assert.doesNotMatch(code, /el\('(?:details|summary|select)'|window\.confirm/);
  assert.match(code, /role: 'status'/);
  assert.match(code, /role: 'alert'/);
});
