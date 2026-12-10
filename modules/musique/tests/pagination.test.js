import assert from 'node:assert/strict';
import { registerHooks } from 'node:module';
import { setImmediate } from 'node:timers/promises';
import test from 'node:test';

const dom = new URL('../../../web/public/dom.js', import.meta.url).href;
const socle = 'data:text/javascript,' + encodeURIComponent(`export { el, svg } from '/app/dom.js';
  export const restaurerFenetre = () => false, fermerFenetreReduite = () => {}, equiperFenetre = () => {},
    chargerFeuilleModule = async () => {}, actionBarre = () => null, equiperBarreApp = (barre) => barre,
    lireCsrf = () => null, api = () => { throw new Error('Route privée inattendue'); };`);

class Element extends EventTarget {
  children = [];
  dataset = {};
  attributs = new Map();
  classList = { contains: (nom) => this.className?.split(' ').includes(nom) };
  clientWidth = 1000;
  style = { setProperty() {} };
  paused = true;

  constructor(tag) { super(); this.tag = tag; }
  get isConnected() { return document.body.contains(this); }
  setAttribute(nom, valeur) {
    this.attributs.set(nom, valeur);
    if (nom.startsWith('data-')) this.dataset[nom.slice(5)] = valeur;
    if (nom === 'value') this.value = valeur;
  }
  getAttribute(nom) { return this.attributs.get(nom) ?? null; }
  removeAttribute(nom) { this.attributs.delete(nom); }
  toggleAttribute(nom, actif) { if (actif) this.setAttribute(nom, ''); else this.removeAttribute(nom); }
  append(...enfants) {
    for (const e of enfants) if (e instanceof Element) e.parentElement = this;
    this.children.push(...enfants);
  }
  replaceChildren(...enfants) {
    for (const e of this.children.slice()) if (e instanceof Element) e.remove();
    this.children = [];
    this.append(...enfants);
  }
  replaceWith(...noeuds) {
    const parent = this.parentElement, position = parent.children.indexOf(this);
    this.remove();
    parent.children.splice(position, 0, ...noeuds);
    for (const n of noeuds) n.parentElement = parent;
  }
  remove() {
    if (!this.parentElement) return;
    if (this.contains(document.activeElement)) document.activeElement = document.body;
    this.parentElement.children.splice(this.parentElement.children.indexOf(this), 1);
    this.parentElement = null;
  }
  *parcourir() { yield this; for (const e of this.children) if (e instanceof Element) yield* e.parcourir(); }
  contains(noeud) { return [...this.parcourir()].includes(noeud); }
  matches(selecteur) {
    if (selecteur.startsWith('.')) return this.classList.contains(selecteur.slice(1));
    const [, attr, valeur] = /^\[([^=]+)="([^"]*)"\]$/.exec(selecteur) ?? [];
    return attr ? this.getAttribute(attr) === valeur : this.tag === selecteur;
  }
  querySelectorAll(selecteur) { return [...this.parcourir()].slice(1).filter(e => e.matches(selecteur)); }
  querySelector(selecteur) { return this.querySelectorAll(selecteur)[0] ?? null; }
  focus() { document.activeElement = this; }
  showModal() { this.open = true; }
  async play() { this.paused = false; }
  clic() { this.dispatchEvent(new Event('click')); }
}

test('Musique : la fin d’un morceau conserve le bouton de pagination et son focus', async (t) => {
  const document = Object.assign(new EventTarget(), { body: new Element('body'), createElement: (tag) => new Element(tag),
    createElementNS: (_espace, tag) => new Element(tag), querySelector: () => null });
  const globals = { document, CSS: { escape: (s) => s }, requestAnimationFrame: () => {}, addEventListener: () => {},
    IntersectionObserver: class { observe() {} } };
  Object.assign(globalThis, globals);
  t.after(() => { for (const cle of Object.keys(globals)) delete globalThis[cle]; });
  const chemins = new Map([['/app/socle.js', socle], ['/app/dom.js', dom]]);
  const hooks = registerHooks({ resolve: (id, contexte, suite) => chemins.has(id)
    ? { shortCircuit: true, url: chemins.get(id) } : suite(id, contexte) });
  const { ouvrirApp } = await import('../portail/musique.js').finally(() => hooks.deregister());

  const artiste = { id: 'artiste-fictif', nom: 'Artiste fictif' };
  const titres = [{ id: 'piste-1', titre: 'Piste fictive' }, { id: 'piste-2', titre: 'Piste suivante' }];
  const routes = new Map([
    ['/api/musique/bibliotheque', { artistes: [artiste] }],
    ['/api/musique/artistes/artiste-fictif', { albums: [], apparitions: [], titres, totalTitres: 101, precedent: null, suivant: 100 }],
    ['/api/musique/artistes/artiste-fictif?debut=100', { titres: [{ id: 'piste-3', titre: 'Dernière piste' }],
      totalTitres: 101, precedent: 0, suivant: null }],
  ]);
  t.mock.method(globalThis, 'fetch', async (route) => Response.json(routes.get(route)));
  const dialogue = ouvrirApp();
  await setImmediate();
  dialogue.querySelector('.mus-ligne').clic();
  await setImmediate();
  const section = dialogue.querySelector('.mus-titres-artiste');
  section.querySelector('.mus-titre').clic();
  const pagination = () => [...dialogue.parcourir()].find(e => e.textContent === 'Titres suivants');
  const bouton = pagination();
  bouton.focus();
  document.body.querySelector('.mus-audio').dispatchEvent(new Event('ended'));
  assert.equal(pagination() === bouton, true, 'le bouton reste dans le document');
  assert.equal(document.activeElement === bouton, true, 'le focus reste sur le bouton');
  assert.equal(section.querySelector('[data-titre="piste-2"]').getAttribute('aria-current'), 'true');
  bouton.clic();
  await setImmediate();
  assert.ok(dialogue.querySelector('[data-titre="piste-3"]'));
  assert.equal(document.activeElement, dialogue.querySelector('.mus-titres-artiste').querySelector('h3'));
});
