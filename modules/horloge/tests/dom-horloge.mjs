import { registerHooks } from 'node:module';

const dom = new URL('../../../web/public/dom.js', import.meta.url).href;
const barre = new URL('../../../web/public/barre-app.js', import.meta.url).href;
const socle = 'data:text/javascript,' + encodeURIComponent(`
  export const planifier = () => {}, iconeMono = () => null, partiesHeure = () => ({}), VILLES_DEFAUT = [];
  export { el, svg } from '/app/dom.js';
  export { actionBarre, equiperBarreApp } from '/app/barre-app.js';
  export const chargerFeuilleModule = async () => {}, restaurerFenetre = () => false,
    equiperFenetre = (dialogue) => dialogue.showModal(),
    fuseauReglages = () => 'Europe/Paris', localeReglages = () => 'fr-FR',
    villeDuFuseau = (f) => f.split('/').at(-1).replaceAll('_', ' '),
    formaterHeure = (date, { fuseau }) => new Intl.DateTimeFormat('fr-FR', {
      timeZone: fuseau, hour: '2-digit', minute: '2-digit'
    }).format(date);
`);

class Element extends EventTarget {
  enfants = [];
  attributs = new Map();
  dataset = {};
  className = '';
  texte = '';
  disabled = false;
  hidden = false;
  checked = false;
  classList = {
    contains: (nom) => this.className.split(' ').includes(nom),
    add: (nom) => this.classList.toggle(nom, true),
    toggle: (nom, actif = !this.classList.contains(nom)) => {
      this.className = this.className.split(' ').filter((classe) => classe && classe !== nom).concat(actif ? [nom] : []).join(' ');
    },
  };

  constructor(balise) { super(); this.balise = balise; }
  get children() { return this.enfants.filter((n) => n instanceof Element); }
  get textContent() { return this.texte + this.enfants.map((n) => n.textContent ?? n).join(''); }
  set textContent(texte) { this.replaceChildren(); this.texte = String(texte); }
  get value() { return this.valeur ?? this.getAttribute('value') ?? ''; }
  set value(valeur) { this.valeur = String(valeur); }
  setAttribute(nom, valeur) {
    this.attributs.set(nom, String(valeur));
    if (nom === 'class') this.className = valeur;
    if (nom === 'checked') this.checked = true;
    if (nom === 'hidden') this.hidden = true;
    if (nom === 'disabled') this.disabled = true;
    if (nom === 'id') this.id = valeur;
    if (nom.startsWith('data-')) this.dataset[nom.slice(5)] = valeur;
  }
  getAttribute(nom) { return this.attributs.get(nom) ?? null; }
  removeAttribute(nom) { this.attributs.delete(nom); }
  append(...noeuds) {
    for (const n of noeuds) if (n instanceof Element) { n.remove(); n.parentElement = this; }
    this.enfants.push(...noeuds);
  }
  prepend(noeud) { this.append(noeud); this.enfants.unshift(this.enfants.pop()); }
  after(noeud) {
    this.parentElement.append(noeud);
    this.parentElement.enfants.pop();
    this.parentElement.enfants.splice(this.parentElement.enfants.indexOf(this) + 1, 0, noeud);
  }
  replaceChildren(...noeuds) {
    for (const e of this.children) e.remove();
    this.enfants = [];
    this.texte = '';
    this.append(...noeuds);
  }
  remove() {
    if (!this.parentElement) return;
    if (this.contains(document.activeElement)) document.activeElement = document.body;
    this.parentElement.enfants.splice(this.parentElement.enfants.indexOf(this), 1);
    this.parentElement = null;
  }
  *parcourir() { yield this; for (const e of this.children) yield* e.parcourir(); }
  contains(noeud) { return [...this.parcourir()].includes(noeud); }
  matches(selecteur) {
    if (selecteur.startsWith('.')) return this.classList.contains(selecteur.slice(1));
    if (selecteur.startsWith('#')) return this.id === selecteur.slice(1);
    const [, balise, attr, valeur] = /^(\w*)\[([^=\]]+)(?:="([^"]*)")?\]$/.exec(selecteur) ?? [];
    if (!attr) return this.balise === selecteur;
    return (!balise || this.balise === balise) && (valeur === undefined ? this.attributs.has(attr) : this.getAttribute(attr) === valeur);
  }
  querySelectorAll(selecteur) {
    if (selecteur.startsWith(':scope > ')) return this.children.filter((n) => n.matches(selecteur.slice(9)));
    return [...this.parcourir()].slice(1).filter((n) => selecteur.split(', ').some((s) => n.matches(s)));
  }
  querySelector(selecteur) { return this.querySelectorAll(selecteur)[0] ?? null; }
  focus() { if (!this.disabled && !this.hidden) document.activeElement = this; }
  showModal() { this.open = true; }
  close() { this.open = false; this.dispatchEvent(new Event('close')); }
  clic() {
    if (this.disabled || this.hidden) return;
    if (!this.dispatchEvent(new Event('click', { cancelable: true }))) return;
    if (this.getAttribute('type') !== 'submit') return;
    let formulaire = this.parentElement;
    while (formulaire && formulaire.balise !== 'form') formulaire = formulaire.parentElement;
    formulaire?.dispatchEvent(new Event('submit', { cancelable: true }));
  }
}

export function installerHorloge(t, maintenant = new Date('2026-12-01T09:08:30Z')) {
  const body = new Element('body'), head = new Element('head');
  const evenements = new EventTarget();
  const document = Object.assign(new EventTarget(), {
    body, head, activeElement: body, createElement: (tag) => new Element(tag), createElementNS: (_, tag) => new Element(tag),
    querySelector: (s) => head.querySelector(s) ?? body.querySelector(s),
  });
  const memoire = new Map();
  const globals = {
    document, window: evenements,
    localStorage: { getItem: (cle) => memoire.get(cle) ?? null, setItem: (cle, texte) => memoire.set(cle, texte) },
    AudioContext: class { async resume() { throw new Error('Audio bloqué'); } },
  };
  Object.assign(globalThis, globals);
  t.mock.timers.enable({ apis: ['Date', 'setTimeout', 'setInterval'], now: maintenant });
  t.after(() => { for (const cle of Object.keys(globals)) delete globalThis[cle]; });
  return { document, memoire };
}

const chemins = new Map([['/app/socle.js', socle], ['/app/dom.js', dom], ['/app/barre-app.js', barre]]);
const crochet = registerHooks({ resolve: (id, contexte, suite) => chemins.has(id)
  ? { shortCircuit: true, url: chemins.get(id) } : suite(id, contexte) });
export const [{ ouvrirApp }, { monter }] = await Promise.all([
  import('../portail/horloge.js'), import('../portail/widgets/horloge.js'), import('../portail/horloge-carte.js'),
]).finally(() => crochet.deregister());

export function saisir(champ, valeur) {
  champ.value = valeur;
  champ.dispatchEvent(new Event('input'));
}
