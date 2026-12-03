import test from 'node:test';
import assert from 'node:assert/strict';
import { equiperFenetre } from '../web/public/fenetres.js';

test('le plein écran focalise le contrôle choisi ou le titre après l’ouverture modale', (t) => {
  const traces = [];
  class Noeud extends EventTarget {
    classList = { add() {}, toggle() {}, contains() { return true; } };
    attributs = new Map();
    append() {}
    prepend() {}
    closest() { return null; }
    showModal() { traces.push('showModal'); this.open = true; }
    hasAttribute(nom) { return this.attributs.has(nom); }
    setAttribute(nom, valeur) { this.attributs.set(nom, valeur); }
    focus(options) { traces.push([this, options]); document.activeElement = this; }
  }
  const corps = new Noeud();
  const doc = { body: corps, activeElement: corps, createElement: () => new Noeud(), querySelector: () => null };
  const globals = { document: doc, localStorage: { getItem: () => null }, addEventListener() {} };
  for (const [nom, valeur] of Object.entries(globals)) {
    const ancien = Object.getOwnPropertyDescriptor(globalThis, nom);
    Object.defineProperty(globalThis, nom, { configurable: true, value: valeur });
    t.after(() => ancien ? Object.defineProperty(globalThis, nom, ancien) : delete globalThis[nom]);
  }

  for (const explicite of [false, true]) {
    const dialogue = new Noeud();
    const barre = new Noeud();
    barre.querySelector = () => null;
    const titre = new Noeud();
    const bouton = new Noeud();
    bouton.setAttribute('tabindex', '0');
    dialogue.querySelector = (selecteur) => selecteur === 'h1' ? titre : null;
    traces.length = 0;
    equiperFenetre(dialogue, barre, { id: 'temoin', titre: 'Témoin', focusInitial: explicite ? bouton : undefined });
    assert.deepEqual(traces, ['showModal', [explicite ? bouton : titre, { preventScroll: true }]]);
    assert.equal((explicite ? bouton : titre).attributs.get('tabindex'), explicite ? '0' : '-1');
  }
});
