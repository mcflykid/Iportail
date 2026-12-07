import { test } from 'node:test';
import assert from 'node:assert/strict';
import { equiperBalayage } from '../modules/actualites/portail/actualites-balayage.js';

test('le balayage ouvre une seule ligne et ne déclenche aucune action', () => {
  const etat = {};
  let activations = 0;
  function carte() {
    const ligne = new EventTarget();
    const article = new EventTarget();
    const panneau = { hidden: true, ownerDocument: {}, contains: () => false };
    const bouton = new EventTarget();
    bouton.setAttribute = () => {};
    equiperBalayage(etat, ligne, article, bouton, panneau);
    article.addEventListener('click', () => activations++);
    return { article, panneau };
  }
  function geste({ article }, x, y, fin = 'pointerup') {
    for (const [type, clientX, clientY] of [['pointerdown', 120, 10], [fin, x, y]]) {
      article.dispatchEvent(Object.assign(new Event(type), {
        pointerType: 'touch', isPrimary: true, pointerId: 1, clientX, clientY,
      }));
    }
  }
  const premiere = carte();
  const seconde = carte();
  geste(premiere, 110, 110);
  assert.equal(premiere.panneau.hidden, true);
  geste(premiere, 30, 10, 'pointercancel');
  assert.equal(premiere.panneau.hidden, true);
  geste(premiere, 30, 10);
  assert.equal(premiere.panneau.hidden, false);
  premiere.article.dispatchEvent(Object.assign(new Event('click', { cancelable: true }), { detail: 1 }));
  assert.equal(activations, 0);
  geste(seconde, 30, 10);
  assert.equal(premiere.panneau.hidden, true);
  assert.equal(seconde.panneau.hidden, false);
  geste(seconde, 200, 10);
  assert.equal(seconde.panneau.hidden, true);
});
