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

test('un appui tactile prolongé sélectionne sans ouvrir l’article, seul et sans déplacement', () => {
  const article = new EventTarget();
  let selections = 0, ouvertures = 0;
  const panneau = { hidden: true };
  equiperBalayage({}, new EventTarget(), article, new EventTarget(), panneau, () => selections++);
  article.addEventListener('click', () => ouvertures++);
  function pointer(type, temps, clientX = 0, pointerType = 'touch') {
    const evenement = Object.assign(new Event(type), { pointerType, isPrimary: true, pointerId: 1, clientX, clientY: 0 });
    Object.defineProperty(evenement, 'timeStamp', { value: temps });
    article.dispatchEvent(evenement);
  }
  pointer('pointerdown', 0);
  pointer('pointerup', 100);
  article.dispatchEvent(Object.assign(new Event('click', { cancelable: true }), { detail: 1 }));
  pointer('pointerdown', 200);
  pointer('pointermove', 300, 20);
  pointer('pointerup', 800);
  pointer('pointerdown', 900);
  pointer('pointercancel', 950);
  pointer('pointerup', 1500);
  pointer('pointerdown', 1600, 0, 'mouse');
  pointer('pointerup', 2200, 0, 'mouse');
  assert.equal(selections, 0);

  pointer('pointerdown', 2300);
  pointer('pointerup', 2900);
  const clic = Object.assign(new Event('click', { cancelable: true }), { detail: 1 });
  article.dispatchEvent(clic);
  assert.equal(selections, 1);
  assert.equal(ouvertures, 1);
  assert.equal(panneau.hidden, true);
  assert.equal(clic.defaultPrevented, true);
});
