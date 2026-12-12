import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';

test('les abonnements reprennent les briques de Réglages et la confirmation native', () => {
  const code = readFileSync(new URL('../modules/actualites/portail/actualites-gestion.js', import.meta.url), 'utf8');
  assert.match(code, /import \{[^}]*groupe[^}]*interrupteur[^}]*rangee[^}]*\} from ['"]\/app\/socle\.js['"]/);
  assert.match(code, /el\('dialog'/);
  assert.doesNotMatch(code, /el\('(?:details|summary|select)'|window\.confirm/);
  assert.match(code, /role: 'status'/);
  assert.match(code, /role: 'alert'/);
});

test('les composants de formulaire gardent la même instance côté app et Réglages', async () => {
  await import('./porte-socle-node.mjs');
  const [porte, admin] = await Promise.all([import('/app/socle.js'), import('../web/admin/composants-ios.js')]);
  for (const nom of ['groupe', 'rangee', 'interrupteur', 'segmente']) {
    assert.equal(typeof porte[nom], 'function');
    assert.equal(porte[nom], admin[nom]);
  }
});

test('le lecteur livre ses styles de navigation et de confirmation avec son module', () => {
  const css = readFileSync(new URL('../modules/actualites/portail/actualites.css', import.meta.url), 'utf8');
  assert.match(css, /\.actualites-fenetre \.actualites-navigation\[hidden\] \{ display: none; \}/);
  assert.match(css, /\.actualites-feuille::backdrop \{ background: var\(--voile\); \}/);
  assert.match(css, /\.actualites-fenetre \.actualites-une strong \{ -webkit-line-clamp: 2; line-clamp: 2; \}/);
});
