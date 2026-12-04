import assert from 'node:assert/strict';
import test from 'node:test';
import { lierZoomDockPrototype } from '../web/public/affichage.js';

test('le zoom du Dock suit la dernière position et mesure les commandes fixes', () => {
  let frame;
  const valeurs = [0, 72, 144].map((left) => {
    const styles = new Map();
    const tuile = { style: {
      setProperty: (nom, valeur) => styles.set(nom, valeur),
      removeProperty: (nom) => styles.delete(nom),
    } };
    return {
      styles,
      getBoundingClientRect: () => ({ left, width: 48 }),
      querySelector: () => tuile,
    };
  });
  const dock = { querySelectorAll: () => valeurs, matches: () => true };
  lierZoomDockPrototype(dock, {
    matchMedia: () => ({ matches: true }),
    requestAnimationFrame: (fn) => { frame = fn; return 1; },
    cancelAnimationFrame: () => { frame = undefined; },
  });
  dock.onpointermove({ pointerType: 'touch', clientX: 24 });
  assert.equal(frame, undefined);
  dock.onpointermove({ pointerType: 'mouse', clientX: 24 });
  dock.onpointermove({ pointerType: 'mouse', clientX: 96 });
  const animation = frame;
  frame = undefined;
  animation();
  assert.deepEqual(valeurs.map(({ styles }) => Number(styles.get('--dock-influence'))), [.25, 1, .25]);
  dock.onpointerleave();
  assert.ok(valeurs.every(({ styles }) => styles.size === 0));
  dock.matches = () => false;
  dock.onpointermove({ pointerType: 'mouse', clientX: 24 });
  assert.equal(frame, undefined);
});
