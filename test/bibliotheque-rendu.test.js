import assert from 'node:assert/strict';
import test from 'node:test';
import { bibliotheque } from '../web/public/bibliotheque.js';
import { el } from '../web/public/dom.js';

class Noeud extends EventTarget {
  constructor(tag) { super(); this.tag = tag; }
  enfants = [];
  attributs = {};
  value = '';
  classList = { toggle() {} };
  setAttribute(nom, valeur) { this.attributs[nom] = valeur; }
  removeAttribute(nom) { delete this.attributs[nom]; }
  append(...enfants) { this.enfants.push(...enfants); }
  replaceChildren(...enfants) { this.enfants = enfants; }
  lister() { return [this, ...this.enfants.flatMap((n) => n.lister())]; }
  querySelector(selecteur) {
    return this.lister().find((n) => n.className?.split(' ').includes(selecteur.slice(1)));
  }
  querySelectorAll(selecteur) {
    const attribut = /^\[([\w-]+)\]$/.exec(selecteur)?.[1];
    return this.lister().slice(1).filter((n) => attribut in n.attributs);
  }
  click() { this.dispatchEvent(new Event('click', { cancelable: true })); }
  structure() { return [this.tag, this.className, this.textContent, this.enfants.map((n) => n.structure())]; }
}

test('la bibliothèque conserve les tuiles et leurs libellés en édition, dans les catégories et la recherche', (t) => {
  globalThis.dispatchEvent = () => {};
  t.after(() => { delete globalThis.dispatchEvent; });
  const precedent = globalThis.document;
  globalThis.document = { createElement: (tag) => new Noeud(tag), createElementNS: (_, tag) => new Noeud(tag) };
  t.after(() => { if (precedent) globalThis.document = precedent; else delete globalThis.document; });
  const apps = { plex: { label: 'Plex' }, 'systeme:calendrier': { label: 'Calendrier', systeme: 'calendrier' } };
  const lancements = [], placements = [];
  const icone = (app, id, action) => el(app.systeme ? 'button' : 'a', { classe: 'app', onclick: action ?? (() => lancements.push(id)) },
    el('span', { classe: 'tuile' }, app.systeme ? el('b', { texte: '24' }) : el('img')),
    el('span', { classe: 'etiquette', texte: app.label }));
  const normale = bibliotheque(apps, 0, icone);
  const edition = bibliotheque(apps, 0, icone, (id) => placements.push(id));
  const tuiles = (racine) => racine.lister().filter((n) => 'data-biblio-app' in n.attributs);
  assert.deepEqual(tuiles(edition).map((n) => n.structure()), tuiles(normale).map((n) => n.structure()));
  for (const racine of [normale, edition]) racine.lister().find((n) => n.tag === 'input').dispatchEvent(new Event('focus'));
  assert.deepEqual(tuiles(edition).map((n) => n.structure()), tuiles(normale).map((n) => n.structure()));
  for (const noeud of tuiles(edition)) noeud.dispatchEvent(new Event('click', { cancelable: true }));
  assert.deepEqual(placements, ['systeme:calendrier', 'plex']);
  assert.deepEqual(lancements, []);
});

test('Entrée dans la recherche ouvre la seule app trouvée, et rien quand plusieurs restent', (t) => {
  globalThis.dispatchEvent = () => {};
  t.after(() => { delete globalThis.dispatchEvent; });
  const precedent = globalThis.document;
  globalThis.document = { createElement: (tag) => new Noeud(tag), createElementNS: (_, tag) => new Noeud(tag) };
  t.after(() => { if (precedent) globalThis.document = precedent; else delete globalThis.document; });
  const apps = { plex: { label: 'Plex' }, prowlarr: { label: 'Prowlarr' }, seerr: { label: 'Seerr' } };
  const lancements = [];
  const icone = (app, id) => el('a', { classe: 'app', onclick: () => lancements.push(id) }, el('span', { classe: 'etiquette', texte: app.label }));
  const racine = bibliotheque(apps, 0, icone);
  const champ = racine.lister().find((n) => n.tag === 'input');
  const entree = () => { const e = new Event('keydown', { cancelable: true }); e.key = 'Enter'; champ.dispatchEvent(e); return e; };
  champ.dispatchEvent(new Event('focus'));
  champ.value = 'p';
  champ.dispatchEvent(new Event('input'));
  assert.equal(entree().defaultPrevented, false, 'deux apps : Entrée ne choisit pas à la place de la personne');
  champ.value = 'plex';
  champ.dispatchEvent(new Event('input'));
  assert.equal(entree().defaultPrevented, true);
  assert.deepEqual(lancements, ['plex']);
});
