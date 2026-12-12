import test from 'node:test';
import assert from 'node:assert/strict';
import { poserDock } from '../web/public/affichage.js';

test('le Dock conserve les raccourcis fixes et reçoit les ouvertures du dernier rendu', () => {
  const dock = { children: [], insertBefore(n, voisin) {
    this.children.splice(voisin ? this.children.indexOf(voisin) : this.children.length, 0, n);
  } };
  const element = classe => ({
    outerHTML: '<span class="' + classe + '"></span>',
    classList: { contains: nom => nom === classe },
    remove() { dock.children.splice(dock.children.indexOf(this), 1); },
  });
  const dessiner = () => {
    const recentes = element('dock-apps-recentes');
    poserDock(dock, [{ noeud: element('fixe') }, { noeud: recentes }]);
    return nom => { recentes.textContent = nom; };
  };
  const avant = dessiner();
  const fixe = dock.children[0];
  const ouvrir = dessiner();
  ouvrir('Lecture');
  avant('Ancienne session');
  assert.equal(dock.children.length, 2);
  assert.equal(dock.children[0], fixe);
  assert.equal(dock.children[1].textContent, 'Lecture');
});
