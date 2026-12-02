// Gestes et raccourcis des centres (étape 2, partage convenu avec l'app Notifications) : fonctions pures.
import assert from 'node:assert/strict';
import test from 'node:test';
import { toucheRaccourci, zoneBordHaut } from '../web/public/gestes-centres.js';

// Évènement clavier fictif : seules les propriétés lues comptent.
const touche = (key, extra = {}) => ({ key, ctrlKey: false, metaKey: false, altKey: false, repeat: false, defaultPrevented: false,
  target: { matches: () => false, isContentEditable: false }, ...extra });

test('N ouvre les notifications, C le Centre de contrôle, en minuscule comme en majuscule', () => {
  assert.equal(toucheRaccourci(touche('n'), { actifs: true }), 'notifications');
  assert.equal(toucheRaccourci(touche('N', { shiftKey: true }), { actifs: true }), 'notifications');
  assert.equal(toucheRaccourci(touche('c'), { actifs: true }), 'controle');
  // Étape 3a : V verrouille le portail (écran de confidentialité).
  assert.equal(toucheRaccourci(touche('v'), { actifs: true }), 'verrouiller');
  assert.equal(toucheRaccourci(touche('v', { metaKey: true }), { actifs: true }), null, 'Cmd+V reste le collage');
  assert.equal(toucheRaccourci(touche('x'), { actifs: true }), null);
});

test('les raccourcis à une touche se taisent quand il le faut', () => {
  // Réglage « Raccourcis à une touche » coupé (WCAG 2.1.4).
  assert.equal(toucheRaccourci(touche('n'), { actifs: false }), null);
  // Touches de modification : Cmd+C, Ctrl+N, Alt+N gardent leur sens habituel.
  for (const mod of ['ctrlKey', 'metaKey', 'altKey']) assert.equal(toucheRaccourci(touche('c', { [mod]: true }), { actifs: true }), null, mod);
  // Touche maintenue, évènement déjà traité.
  assert.equal(toucheRaccourci(touche('n', { repeat: true }), { actifs: true }), null);
  assert.equal(toucheRaccourci(touche('n', { defaultPrevented: true }), { actifs: true }), null);
  // Saisie : champ, zone de texte, liste, contenu modifiable.
  assert.equal(toucheRaccourci(touche('n', { target: { matches: () => true, isContentEditable: false } }), { actifs: true }), null);
  assert.equal(toucheRaccourci(touche('n', { target: { matches: () => false, isContentEditable: true } }), { actifs: true }), null);
  assert.equal(toucheRaccourci(touche('n', { target: null }), { actifs: true }), 'notifications');
});

test('le bord supérieur se partage : deux tiers gauches pour les notifications, tiers droit pour le Centre de contrôle', () => {
  const largeur = 1200;
  assert.equal(zoneBordHaut(10, 20, largeur), 'notifications');
  assert.equal(zoneBordHaut(799, 20, largeur), 'notifications');
  assert.equal(zoneBordHaut(800, 20, largeur), 'controle');
  assert.equal(zoneBordHaut(1190, 63, largeur), 'controle');
  // Hors du bandeau du haut (64 px) : aucun centre.
  assert.equal(zoneBordHaut(100, 64, largeur), null);
  assert.equal(zoneBordHaut(100, 20, 0), null);
});
