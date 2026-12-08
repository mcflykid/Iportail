// Liquid Glass du Dock et des widgets : feuille commune, rien d’animé au repos, mouvement en opacity seulement.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';

const lire = (chemin) => readFileSync(new URL('../' + chemin, import.meta.url), 'utf8');

test('le Dock et les cartes de widgets portent le verre commun', () => {
  assert.match(lire('web/public/index.html'), /<footer id="dock" class="verre-reflet"/);
  assert.match(lire('web/public/widgets.js'), /classe: 'carte verre-reflet '/);
  const css = lire('web/public/verre-accueil.css');
  assert.doesNotMatch(css, /backdrop-filter|infinite/);
  assert.match(css, /prefers-reduced-motion: no-preference/);
  assert.match(css, /::before, :is\(\.carte, #dock\)\.verre-reflet::after \{ corner-shape: inherit; \}/, 'liseré à la forme des coins');
});
