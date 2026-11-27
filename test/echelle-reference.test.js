// Format de référence 1280 × 800 : en paysage on réduit la page d'un même facteur sous cette taille, jamais au-dessus.
import test from 'node:test';
import assert from 'node:assert/strict';
const { echelleReference } = await import('../web/public/accessibilite.js');

test('échelle de la page selon la taille de la fenêtre', () => {
  assert.equal(echelleReference(1280, 800), 1);
  assert.equal(echelleReference(1920, 1080), 1, 'rien ne grossit au-dessus de la référence');
  assert.equal(echelleReference(2560, 1440), 1);
  assert.equal(echelleReference(1024, 768), 0.8, 'limité par la largeur');
  assert.equal(echelleReference(1280, 640), 0.8, 'limité par la hauteur');
  assert.equal(echelleReference(1000, 700), 0.781, 'limité par la largeur, arrondi à 3 décimales');
});

test('en portrait la page n’est pas réduite : mise en page portrait propre', () => {
  assert.equal(echelleReference(800, 1000), 1);
  assert.equal(echelleReference(430, 932), 1);
  assert.equal(echelleReference(1080, 1920), 1);
});
