import assert from 'node:assert/strict';
import test from 'node:test';
import { readFile } from 'node:fs/promises';
import * as widgets from '../web/public/widgets.js';

class Noeud extends EventTarget {
  enfants = [];
  attributs = {};
  style = { setProperty() {} };
  showPopover() {}
  setAttribute(nom, valeur) {
    this.attributs[nom] = String(valeur);
    if (nom === 'value') this.value = String(valeur);
  }
  append(...enfants) {
    enfants.forEach(enfant => { enfant.parent = this; });
    this.enfants.push(...enfants);
  }
  replaceChildren(...enfants) { this.enfants = []; this.append(...enfants); }
  remove() { this.parent.enfants = this.parent.enfants.filter(enfant => enfant !== this); }
  get isConnected() { return this.parent?.enfants.includes(this); }
  getBoundingClientRect() { return { left: 10, right: 100, top: 0, bottom: 30, width: 90 }; }
  focus() {
    if (document.activeElement === this) return;
    document.activeElement = this;
    this.dispatchEvent(new Event('focus'));
  }
}

test('deux séries de quatre points partagent le détail et le repère au survol, au toucher et au clavier', (t) => {
  globalThis.document = { createElement: () => new Noeud(), createElementNS: () => new Noeud() };
  globalThis.innerWidth = 1000;
  globalThis.innerHeight = 800;
  t.after(() => {
    delete globalThis.document;
    delete globalThis.innerWidth;
    delete globalThis.innerHeight;
  });
  const cartes = new Noeud();
  const points = [0, 1, 2, 3].map(i => ({
    date: Date.UTC(2026, 11, 3, 10 + i), valeurs: [11 + i, 21 + i],
  }));
  const interaction = widgets.creerHistoriqueMini(cartes);
  const courbes = ['Disque A', 'Disque B'].map((nom, i) => {
    const mini = new Noeud();
    const repere = new Noeud();
    repere.setAttribute('visibility', 'hidden');
    const zone = interaction.equiper(mini, repere, points, { nom, unite: '°C' }, i);
    const curseur = zone.enfants[0];
    assert.equal(curseur.attributs.type, 'range');
    assert.equal(curseur.attributs['aria-label'], 'Historique · ' + nom);
    return { mini, curseur, repere, nom };
  });
  const envoyer = (noeud, type, champs = {}) =>
    noeud.dispatchEvent(Object.assign(new Event(type, { cancelable: true }), champs));
  const verifier = (i, k, survol = false) => {
    assert.equal(cartes.enfants.length, 1);
    const { nom, repere, curseur } = courbes[i];
    const bulle = cartes.enfants[0];
    assert.match(bulle.enfants[0].textContent, new RegExp((11 + k) + ':00'));
    assert.equal(bulle.enfants[1].textContent, nom + ' : ' + points[k].valeurs[i] + ' °C');
    assert.equal(repere.attributs.visibility, 'visible');
    assert.equal(courbes[1 - i].repere.attributs.visibility, 'hidden');
    if (!survol) assert.equal(curseur.attributs['aria-valuetext'], bulle.enfants[0].textContent + ' · ' + points[k].valeurs[i] + ' °C');
  };
  for (const [i, { mini, curseur }] of courbes.entries()) {
    for (let k = 0; k < points.length; k++) {
      const clientX = 10 + 30 * k;
      envoyer(mini, 'pointermove', { pointerType: 'mouse', clientX });
      verifier(i, k, true);
      envoyer(mini, 'pointerleave', { pointerType: 'mouse' });
      if (k === 0) assert.equal(cartes.enfants.length, 0);
      else verifier(i, k - 1);
      envoyer(mini, 'pointerup', { pointerType: 'touch', clientY: 10, clientX, isPrimary: true });
      envoyer(mini, 'pointerleave', { pointerType: 'touch' });
      verifier(i, k);
    }
    for (let k = 0; k < points.length; k++) {
      curseur.value = String(k);
      envoyer(curseur, 'input');
      verifier(i, k);
    }
    envoyer(curseur, 'keydown', { key: 'Escape' });
    assert.equal(cartes.enfants.length, 0);
  }
  envoyer(courbes[0].mini, 'pointerup', { pointerType: 'touch', clientY: 10, clientX: 40, isPrimary: true });
  envoyer(courbes[1].mini, 'pointerup', { pointerType: 'touch', clientY: 10, clientX: 70, isPrimary: true });
  verifier(1, 2);
  const fermer = cartes.enfants[0].enfants[2];
  fermer.focus();
  envoyer(fermer, 'click');
  assert.equal(cartes.enfants.length, 0);
  assert.equal(document.activeElement, courbes[1].curseur);

  envoyer(courbes[0].mini, 'pointerup', { pointerType: 'touch', clientX: 40, clientY: 10, isPrimary: true });
  const sauvegarde = interaction.memoriser();
  const nouvellesCartes = new Noeud();
  const nouveau = widgets.creerHistoriqueMini(nouvellesCartes);
  const nouveauxPoints = points.map(p => ({ ...p, valeurs: p.valeurs.map(v => v + 1) }));
  for (const [i, { nom }] of courbes.entries()) {
    nouveau.equiper(new Noeud(), new Noeud(), nouveauxPoints, { nom, unite: '°C' }, i);
  }
  nouveau.restaurer(sauvegarde);
  assert.equal(nouvellesCartes.enfants[0].enfants[1].textContent, 'Disque A : 13 °C');
});

test('recréer les mini-courbes à chaque actualisation n’accumule aucun nettoyage', async (t) => {
  const { creerGroupeMinuteurs } = await import('../web/public/dom.js');
  globalThis.document = { createElement: () => new Noeud(), createElementNS: () => new Noeud() };
  t.after(() => { delete globalThis.document; });
  const groupe = creerGroupeMinuteurs();
  const ajouts = t.mock.method(Set.prototype, 'add');
  groupe.construire(() => { for (let i = 0; i < 5; i++) widgets.creerHistoriqueMini(new Noeud()); });
  const nombre = ajouts.mock.callCount();
  ajouts.mock.restore();
  assert.equal(nombre, 0);
  // Le widget porte lui-même l’unique nettoyage, hors de la fonction d’actualisation.
  const source = await readFile(new URL('../web/public/widgets.js', import.meta.url), 'utf8');
  assert.match(source, /let historique;\n[^\n]*\n  auNettoyage\(\(\) => historique\?\.cacher\(\)\);\n  async function maj/);
});
