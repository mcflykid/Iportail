import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';

const lire = nom => readFileSync(new URL(`./exemples/${nom}`, import.meta.url), 'utf8');

test('la comparaison conserve un seul panneau et isole la réfraction du contenu', () => {
  const page = lire('verre-demonstration.html');
  assert.equal((page.match(/<article\b/g) ?? []).length, 1);
  assert.match(page, /<option value="actuel">/);
  assert.match(page, /<option value="refraction">/);
  assert.match(page, /<feDisplacementMap\s+in="SourceGraphic"/);
  assert.match(page, /href="\.\.\/\.\.\/web\/public\/jetons\.css"/);
  assert.match(page, /\.panneau\[data-effet="refraction"\]::before\s*\{[^}]*filter: url\(#deplacement-verre\)/);
  assert.match(page, /@media \(prefers-reduced-transparency: reduce\)\s*\{[^}]*--afficher-refraction: none/);
  assert.match(page, /body\.transparence-reduite\s*\{[^}]*--afficher-refraction: none/);
});

test('le pilote filtre seulement le fond de l’aperçu Verre et prévoit un aplat de repli', () => {
  const css = readFileSync(new URL('../web/admin/reglages-apparence.css', import.meta.url), 'utf8');
  assert.match(css, /\.ios-verre-apercu > \.ios-apercu-refraction\s*\{[^}]*filter: var\(--refraction-apercu, none\)/);
  const reglages = readFileSync(new URL('../web/admin/reglages-commandes.js', import.meta.url), 'utf8');
  assert.match(reglages, /classe === 'ios-verre-apercu'\s*\? el\('div', \{ classe: 'ios-apercu-refraction' \}, couche\)/);
  assert.match(css, /\.ios-verre-apercu > span\s*\{[^}]*background: var\(--carte-opaque\)/);
  assert.match(css, /@supports \(filter: url\("verre-apercu\.svg#refraction"\)\)/);
  assert.match(css, /body:is\(\.transparence-reduite, \.contraste\) \.ios-verre-apercu\s*\{[^}]*--refraction-apercu: none/);
  assert.match(css, /@media \(prefers-reduced-transparency: reduce\), \(prefers-contrast: more\), \(forced-colors: active\)/);
  const svg = readFileSync(new URL('../web/admin/verre-apercu.svg', import.meta.url), 'utf8');
  assert.match(svg, /<filter id="refraction"/);
  assert.match(svg, /<feDisplacementMap in="SourceGraphic"/);
});
