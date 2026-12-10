import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import './porte-socle-node.mjs';
const meteo = await import('../modules/meteo/portail/meteo-detail.js');


test('la zone de défilement Météo est nommée et accessible par Tab', () => {
  const rendu = readFileSync(new URL('../modules/meteo/portail/meteo-detail.js', import.meta.url), 'utf8');
  const attributs = rendu.match(/el\('div', \{ classe: 'md-defile'([^}]*)\}/)?.[1];
  assert.ok(attributs, 'la zone des prévisions déclare des attributs de focus');
  assert.match(attributs, /\btabindex: 0\b/);
  assert.match(attributs, /\brole: 'region'/);
  assert.match(attributs, /'aria-label': 'Prévisions météo'/);
});

test('les flèches et les touches de page font défiler les prévisions', () => {
  const zone = { scrollTop: 0, scrollHeight: 620, clientHeight: 400 };
  const touche = (key, options = {}) => {
    let annule = false;
    meteo.defilerPrevisions({ key, target: zone, currentTarget: zone, preventDefault() { annule = true; }, ...options });
    return annule;
  };

  assert.equal(touche('ArrowDown'), true);
  assert.ok(zone.scrollTop > 0 && zone.scrollTop < 220);
  assert.equal(touche('PageDown'), true);
  assert.equal(zone.scrollTop, 220);
  assert.equal(touche('ArrowUp'), true);
  assert.ok(zone.scrollTop > 0 && zone.scrollTop < 220);
  assert.equal(touche('PageUp'), true);
  assert.equal(zone.scrollTop, 0);

  for (const key of ['Escape', 'Tab']) assert.equal(touche(key), false);
  assert.equal(touche('ArrowDown', { target: {} }), false);
  assert.equal(touche('PageDown', { altKey: true }), false);
  assert.equal(zone.scrollTop, 0);
  zone.scrollHeight = zone.clientHeight;
  assert.equal(touche('ArrowDown'), false);
});
