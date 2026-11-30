import assert from 'node:assert/strict';
import * as modules from 'node:module';
import test from 'node:test';

// Dans le navigateur, ces deux préfixes sont routés par le portail.
function resoudre(specifier, contexte, suivant, web) {
  if (specifier.startsWith('/admin/app/')) specifier = new URL('admin/' + specifier.slice(11), web).href;
  else if (specifier.startsWith('/app/')) specifier = new URL('public/' + specifier.slice(5), web).href;
  return suivant(specifier, contexte);
}
const web = new URL('../web/', import.meta.url).href;
const routes = modules.registerHooks?.({ resolve: (...args) => resoudre(...args, web) });
if (!routes) {
  const resolveur = `
    let web;
    export function initialize(racine) { web = racine; }
    ${resoudre.toString()}
    export function resolve(...args) { return resoudre(...args, web); }
  `;
  modules.register('data:text/javascript,' + encodeURIComponent(resolveur), { parentURL: import.meta.url, data: web });
}
const { bordFeuille, groupe, interrupteur, piloterFeuille, rangee, segmente } = await import('../web/admin/composants-ios.js');
const { choixIconesApps, trouverPlaceDeSortie, sortirAppDepuisDossier, empilagePossible, variantesContextuelles, empilableContextuel } = await import('../web/admin/editeur.js');
const { filtrerPagesMasquees } = await import('../web/public/affichage.js');

test('masquer une page publique préserve ses données, les pages privées et une page publique visible', () => {
  const pages = ['a', 'b', 'c'].map((id, i) => ({ p: { id, prive: id === 'c' }, i }));
  const ids = (masquees) => filtrerPagesMasquees(pages, new Set(masquees)).map(({ p, i }) => [p.id, i]);
  assert.deepEqual(ids(['a', 'c', 'ancienne']), [['b', 1], ['c', 2]]);
  assert.deepEqual(ids(['a', 'b']), [['a', 0], ['c', 2]]);
  assert.equal(pages.length, 3);
});

test('le sélecteur masque les icônes des intégrations retirées et propose celle de Beszel Hub', () => {
  const retires = ['transmission', 'beszelagent', 'beszel-agent', 'scrutiny', 'lidarr', 'immich',
    'jellyfin', 'komga', 'grafana', 'freshrss'];
  const choix = choixIconesApps([...retires.map((id) => id + '.svg'), 'beszel.svg', 'plex.svg', 'immich.webp'],
    '/assets/icons-v2/apps/freshrss-sombre-180.png');
  assert.ok(choix.some(({ chemin }) => chemin === '/assets/icons/plex.svg'));
  assert.ok(choix.some(({ chemin }) => chemin === '/assets/icons/beszel.svg'));
  for (const id of retires) {
    assert.ok(choix.every(({ chemin }) => !chemin.split('/').pop().startsWith(id + '.') &&
      !chemin.split('/').pop().startsWith(id + '-sombre') && !chemin.split('/').pop().startsWith(id + '-180')));
  }
});
routes?.deregister();

test('le sélecteur propose TV par nom ou mot-clé et garde l’icône d’un raccourci existant', () => {
  const chemin = '/assets/icons-v2/divers/tv.png';
  const option = { chemin, nom: 'TV' };
  for (const terme of ['télé', 'television', 'tv', 'FREE', ' streaming ']) {
    assert.ok(choixIconesApps(['freebox.svg'], chemin, terme).some((choix) =>
      choix.chemin === option.chemin && choix.nom === option.nom), terme);
  }
  assert.deepEqual(choixIconesApps([], '', 'horloge'), []);
  const nomImporte = 'abcdef1234567890abcdef1234567890.png';
  const iconeImportee = '/icones-boutique/' + nomImporte;
  assert.deepEqual(choixIconesApps([], iconeImportee, 'abcdef'), [{ chemin: iconeImportee, nom: nomImporte }]);
});

test('le sélecteur trouve les icônes générées dans le groupe Apps et conserve la bibliothèque', () => {
  const choix = choixIconesApps(['plex.png'], '/assets/icons/plex.png', 'Plex');
  assert.deepEqual(choix, [
    { chemin: '/assets/icons-v2/apps/plex.png', nom: 'Plex', groupe: 'Apps' },
    { chemin: '/assets/icons/plex.png', nom: 'plex.png' },
  ]);
});

class Noeud extends EventTarget {
  constructor(tag) {
    super();
    this.tag = tag;
    this.attributs = new Map();
    this.classes = new Set();
    this.classList = {
      add: (nom) => this.classes.add(nom), remove: (nom) => this.classes.delete(nom),
      toggle: (nom, actif) => actif ? this.classes.add(nom) : this.classes.delete(nom),
      contains: (nom) => this.classes.has(nom),
    };
    this.children = [];
  }
  setAttribute(nom, valeur) { this.attributs.set(nom, valeur); }
  getAttribute(nom) { return this.attributs.get(nom); }
  append(...n) { this.children.push(...n); }
  focus() { this.concentre = true; }
}

function documentFactice(t, options = {}) {
  const avant = Object.getOwnPropertyDescriptor(globalThis, 'document');
  const document = { createElement: (tag) => new Noeud(tag), body: { classList: { contains: () => options.reduite === true } } };
  Object.defineProperty(globalThis, 'document', { configurable: true, value: document });
  t.after(() => avant ? Object.defineProperty(globalThis, 'document', avant) : Reflect.deleteProperty(globalThis, 'document'));
}

test('rangées groupées et interrupteurs conservent leurs libellés et mettent à jour la valeur', (t) => {
  documentFactice(t);
  let valeur;
  const bascule = interrupteur(false, (v) => { valeur = v; });
  const section = groupe('Affichage', [rangee({ titre: 'Afficher les pages privées', controle: bascule })], 'Réglages Iportail');
  assert.equal(section.children[1].children[0].children[1], bascule);
  assert.equal(bascule.getAttribute('role'), 'switch');
  assert.equal(bascule.getAttribute('aria-label'), 'Afficher les pages privées');
  bascule.checked = true;
  bascule.dispatchEvent(new Event('change'));
  assert.equal(valeur, true);
});

test('le contrôle segmenté garde le choix pressé et les onglets répondent aux flèches', (t) => {
  documentFactice(t);
  let choisi;
  const tailles = segmente('Taille', [['p', 'Petit'], ['g', 'Grand']], 'p', (v) => { choisi = v; });
  tailles.children[1].dispatchEvent(new Event('click'));
  assert.equal(choisi, 'g');
  assert.equal(tailles.children[1].getAttribute('aria-pressed'), 'true');
  assert.equal(tailles.children[0].getAttribute('aria-pressed'), 'false');
  const onglets = segmente('Catégorie', [['w', 'Widgets'], ['a', 'Apps']], 'w', (v) => { choisi = v; }, { onglets: true });
  const ev = new Event('keydown', { cancelable: true });
  Object.defineProperties(ev, { key: { value: 'ArrowRight' }, target: { value: onglets.children[0] } });
  onglets.dispatchEvent(ev);
  assert.equal(choisi, 'a');
  assert.equal(onglets.children[1].getAttribute('aria-selected'), 'true');
  assert.equal(onglets.children[1].concentre, true);
  assert.equal(onglets.children[0].tabIndex, -1);
});

test('la feuille demande un dialogue modal et traite Échap ou un clic réellement extérieur', (t) => {
  documentFactice(t, { reduite: true });
  const dlg = new Noeud('dialog');
  dlg.showModal = () => { dlg.open = true; dlg.ouvertEnModal = true; };
  dlg.close = () => { dlg.open = false; dlg.dispatchEvent(new Event('close')); };
  dlg.getBoundingClientRect = () => ({ left: 100, right: 400, top: 100, bottom: 500 });
  let fermetures = 0;
  const feuille = piloterFeuille(dlg, () => { fermetures++; });
  feuille.ouvrir();
  assert.equal(dlg.ouvertEnModal, true);
  dlg.dispatchEvent(new Event('cancel', { cancelable: true }));
  assert.equal(dlg.open, false);
  assert.equal(fermetures, 1);
  feuille.ouvrir();
  const pointeur = (type, x, y) => {
    const e = new Event(type);
    Object.defineProperties(e, { clientX: { value: x }, clientY: { value: y } });
    dlg.dispatchEvent(e);
  };
  pointeur('pointerdown', 120, 110);
  pointeur('pointerup', 90, 90);
  assert.equal(dlg.open, true, 'un glissement commencé dans le dialogue ne ferme pas la feuille');
  pointeur('pointerdown', 90, 90);
  pointeur('pointerup', 90, 90);
  assert.equal(dlg.open, false);
  assert.equal(fermetures, 2);
});

test('la feuille laisse l’élément visible quand un côté le permet', () => {
  assert.equal(bordFeuille({ left: 900, right: 1150 }, 1280, 340), 'gauche');
  assert.equal(bordFeuille({ left: 75, right: 325 }, 1280, 340), 'droite');
  assert.equal(bordFeuille({ left: 255, right: 375 }, 390, 340), 'droite');
});

test('pile et dossier priorisent la page source, puis une page de même visibilité', () => {
  const pages = [{ id: 'public', elements: [] }, { id: 'prive', prive: true, elements: [] },
    { id: 'prive-2', prive: true, elements: [] }];
  const q = [];
  assert.deepEqual(trouverPlaceDeSortie(pages, 1, 4, 2, (page, w, h) => {
    q.push([page, w, h]);
    return page === 2 ? { col: 4, lig: 1 } : null;
  }), { q: 2, pos: { col: 4, lig: 1 } });
  assert.deepEqual(q, [[1, 4, 2], [2, 4, 2]]);
  assert.deepEqual(trouverPlaceDeSortie(pages, 1, 4, 2, () => null),
    { q: 3, pos: { col: 0, lig: 0 }, nouvelle: true });
  assert.equal(pages[3].prive, true);
  const maximum = Array.from({ length: 50 }, () => ({ elements: [] }));
  assert.deepEqual(trouverPlaceDeSortie(maximum, 0, 1, 1, () => null),
    { q: 50, pos: { col: 0, lig: 0 }, nouvelle: true });
  assert.equal(maximum.length, 51);
});

test('une app sort à la première case libre de la page du dossier', () => {
  const modele = {
    pages: [{ elements: [{ type: 'dossier', id: 'groupe', col: 0, lig: 0, w: 1, h: 1 }] }, { elements: [] }],
    dossiers: { groupe: { enfants: ['app'] } },
  };
  assert.equal(sortirAppDepuisDossier(modele, 0, 'groupe', 'app', () => null), false);
  assert.deepEqual(modele.dossiers.groupe.enfants, ['app']);
  assert.equal(sortirAppDepuisDossier(modele, 0, 'groupe', 'app', (p) => {
    assert.equal(p, 0);
    return { col: 1, lig: 0 };
  }), true);
  assert.deepEqual(modele.pages[0].elements, [{ type: 'app', id: 'app', w: 1, h: 1, col: 1, lig: 0 }]);
  assert.deepEqual(modele.pages[1].elements, []);
  assert.equal(modele.dossiers.groupe, undefined);
});

test('l’empilage exige la même taille réellement prise en charge par chaque membre', () => {
  const source = { type: 'widget', id: 'heure', w: 2, h: 2 };
  const cible = { type: 'pile', id: 'pile', w: 2, h: 2 };
  const modele = {
    pages: [{ prive: false }],
    widgets: { heure: { type: 'horloge' }, temps: { type: 'meteo' }, disques: { type: 'prive-stats-disques' } },
    piles: { pile: { widgets: ['temps'] } },
  };
  assert.equal(empilagePossible(modele, source, cible, 0), true);
  assert.equal(empilagePossible(modele, source, { ...cible, w: 4 }, 0), false);
  modele.piles.pile.widgets.push('disques');
  assert.equal(empilagePossible(modele, source, cible, 0), false);
  modele.pages[0].prive = true;
  assert.equal(empilagePossible(modele, source, cible, 0), false);
});

test('tâche 137 : empilage refusé entre tailles différentes, mélange réservé/public et au-delà de 10 widgets', () => {
  const widgets = { a: { type: 'horloge', config: {} }, b: { type: 'meteo', config: {} }, s: { type: 'prive-camera', config: {} } };
  for (let i = 0; i < 10; i++) widgets['x' + i] = { type: 'meteo', config: {} };
  const modele = { pages: [{ prive: false, elements: [] }, { prive: true, elements: [] }], widgets, piles: { p10: { widgets: Array.from({ length: 10 }, (_, i) => 'x' + i) }, p2: { widgets: ['b'] } } };
  const source = { type: 'widget', id: 'a', col: 0, lig: 0, w: 2, h: 2 };
  assert.equal(empilagePossible(modele, source, { type: 'widget', id: 'b', col: 2, lig: 0, w: 2, h: 2 }, 0), true);
  assert.equal(empilagePossible(modele, source, { type: 'widget', id: 'b', col: 2, lig: 0, w: 4, h: 2 }, 0), false, 'tailles différentes');
  assert.equal(empilagePossible(modele, source, { type: 'pile', id: 'p10', col: 2, lig: 0, w: 2, h: 2 }, 0), false, 'pile pleine');
  assert.equal(empilagePossible(modele, source, { type: 'widget', id: 's', col: 2, lig: 0, w: 2, h: 2 }, 0), false, 'privé sur page publique');
  assert.equal(empilagePossible(modele, source, { type: 'widget', id: 's', col: 2, lig: 0, w: 2, h: 2 }, 1), true, 'privé sur page privée');
  assert.equal(empilagePossible(modele, source, { type: 'pile', id: 'p2', col: 2, lig: 0, w: 2, h: 2 }, 0), true);
  assert.equal(empilagePossible(modele, source, source, 0), false, 'pas avec soi-même');
});

test('tâche 137 : variantes et empilage proposés au menu contextuel seulement quand ils ont un sens', () => {
  const horloge = { type: 'widget', id: 'h', col: 0, lig: 0, w: 2, h: 2 };
  const modele = { pages: [{ id: 'p1', elements: [horloge, { type: 'widget', id: 'm', col: 2, lig: 0, w: 2, h: 2 }, { type: 'widget', id: 'g', col: 4, lig: 0, w: 4, h: 4 }] }],
    widgets: { h: { type: 'horloge', config: { fuseau: 'Europe/Paris', style: 'analogique' } }, m: { type: 'meteo', config: {} }, g: { type: 'sorties', config: {} } }, piles: {} };
  const cible = { p: 0, type: 'widget', id: 'h' };
  const choix = variantesContextuelles(modele, cible);
  assert.equal(choix.length, 6);
  assert.deepEqual(choix.filter((c) => c.coche).map((c) => c.id), ['']);
  assert.equal(empilableContextuel(modele, cible), true);
  assert.equal(empilableContextuel(modele, { p: 0, type: 'widget', id: 'g' }), false);
  assert.deepEqual(variantesContextuelles(modele, { p: 0, type: 'widget', id: 'g' }), []);
  assert.deepEqual(variantesContextuelles(modele, { pageId: 'p1', type: 'pile', id: 'x' }), []);
});

test('la galerie et l’éditeur exposent les formats du registre commun', async () => {
  const { TAILLES_AUTORISEES } = await import('../web/admin/editeur.js');
  const { FORMATS_WIDGETS } = await import('../web/public/formats-widgets.js');
  for (const [type, collections] of Object.entries(FORMATS_WIDGETS)) {
    assert.deepEqual(TAILLES_AUTORISEES[type], collections, type);
  }
});
