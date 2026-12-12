import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { creerStockage, projectionPublique } from '../server/disposition.js';
import { interfacesDesModules, lireManifestesModules } from '../server/prive/modules.js';
import * as modules from 'node:module';
import test from 'node:test';
import { runInNewContext } from 'node:vm';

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
const { appsNativesVisibles, filtrerPagesMasquees } = await import('../web/public/affichage.js');
const { definirInterfacesModules, definirModules } = await import('../web/public/modules-apps.js');
const { definirExtensionsModules } = await import('../web/public/extensions-modules.js');
const { creerPlacement } = await import('../web/admin/editeur-placement.js');
const { creerGlissement } = await import('../web/admin/editeur-glisser.js');
const { creerEditeurPages } = await import('../web/admin/editeur-pages.js');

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
  const document = Object.assign(new EventTarget(), {
    createElement: (tag) => new Noeud(tag), body: { classList: { contains: () => options.reduite === true } },
  });
  Object.defineProperty(globalThis, 'document', { configurable: true, value: document });
  t.after(() => avant ? Object.defineProperty(globalThis, 'document', avant) : Reflect.deleteProperty(globalThis, 'document'));
  return document;
}

test('la miniature à 390 px affiche l’unique icône en colonne 14 de la grille placée', (t) => {
  const document = documentFactice(t);
  document.createElement = (tag) => Object.assign(new Noeud(tag), {
    dataset: {}, style: { setProperty(nom, valeur) { this[nom] = valeur; } },
    querySelectorAll: () => [], toggleAttribute() {},
  });
  const source = document.createElement('section');
  source.classList.add('page-grille');
  source.dataset.pageId = 'accueil';
  const icone = document.createElement('a');
  Object.assign(icone.dataset, { type: 'app', id: 'exemple' });
  icone.cloneNode = () => document.createElement('a');
  source.append(icone);
  const largeur = 390, hauteur = 600;
  const largeurGrille = 52 + 14 * 56 + 13 * 13;
  Object.assign(source, { clientWidth: largeur, scrollWidth: largeurGrille, clientHeight: hauteur, scrollHeight: hauteur });
  const piste = { clientWidth: largeur, clientHeight: hauteur, querySelectorAll: () => [source] };
  document.getElementById = (id) => id === 'pages' ? piste : document.createElement('div');
  const dimensions = { padding: '14px 26px 8px', gap: '24px 13px',
    gridTemplateColumns: Array(14).fill('56px').join(' '), gridTemplateRows: Array(7).fill('62px').join(' '),
    getPropertyValue: (nom) => nom === '--cols' ? '14' : '' };
  Object.defineProperty(globalThis, 'getComputedStyle', { configurable: true, value: (n) => n === source ? dimensions : { top: '50px' } });
  t.after(() => Reflect.deleteProperty(globalThis, 'getComputedStyle'));
  const page = { id: 'accueil', elements: [{ type: 'app', id: 'exemple', col: 13, lig: 0, w: 1, h: 1 }] };
  const modele = { pages: [page], dock: [], reglages: { fond: { mode: 'couleur', couleur: '#123456' } } };
  const { miniature } = creerEditeurPages({ F: () => modele, dialoguePages: new Noeud('dialog') });
  const [, contenu] = miniature(page).children[0].children;
  assert.equal(contenu.children[0].style.gridColumn, '14 / span 1');
  assert.equal(contenu.style.width, largeurGrille + 'px');
  assert.equal(contenu.style.transform, `scale(${largeur / largeurGrille})`);
  assert.equal(contenu.style.transformOrigin, 'top left');
});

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
  assert.deepEqual(choix.map(({ id }) => id), ['', 'mondiale']);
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

test('seuls les conteneurs avec API proposent le format Moyen', async () => {
  const { taillesConteneur } = await import('../web/admin/editeur-formats.js');
  assert.deepEqual(taillesConteneur('', 'essai'), [[2, 2]]);
  assert.deepEqual(taillesConteneur('filebrowser', 'essai'), [[2, 2]]);
  assert.deepEqual(taillesConteneur('sonarr', 'essai'), [[2, 2], [4, 2]]);
});

test('deux Alt+Flèche droite gardent l’icône focalisée et visible dans le cadre compact', () => {
  // On exécute le gestionnaire de déplacement sans démarrer le reste de l’éditeur.
  const source = readFileSync(new URL('../web/admin/editeur.js', import.meta.url), 'utf8');
  const gestionnaire = source.match(/activerGlisser\(n, \{ kind: 'page'[^\n]+\n      n\.addEventListener\('keydown', ([\s\S]+?\n      \})\);/)?.[1];
  assert.ok(gestionnaire);
  const it = { type: 'app', id: 'atlas', col: 4, lig: 0, w: 1, h: 1 };
  const modele = { apps: {}, pages: [{ elements: [it] }] };
  const msg = { textContent: '' }, annonce = { textContent: '' };
  const F = () => modele;
  const placement = creerPlacement({ F, cfg: () => ({ cols: 14, lignes: 7 }), msg, annonce, etat: {},
    marquer() { msg.textContent = ''; annonce.textContent = ''; } });
  let icone, focus, scrollLeft = 0;
  const montrer = () => { scrollLeft = Math.max(scrollLeft, (it.col + 1) * 60 - 390); };
  function redessiner() {
    const avaitFocus = focus === icone;
    icone = new EventTarget();
    icone.focus = ({ preventScroll } = {}) => {
      if (focus === icone) return;
      focus = icone;
      if (!preventScroll) montrer();
    };
    icone.scrollIntoView = ({ block, inline }) => {
      assert.equal(block, 'nearest');
      assert.equal(inline, 'nearest');
      montrer();
    };
    icone.addEventListener('keydown', runInNewContext(gestionnaire, {
      n: icone, p: 0, type: it.type, id: it.id, F, redessiner, msg,
      planifier: placement.planifier, appliquerPoussee: placement.appliquerPoussee, ancreElement: () => icone,
    }));
    if (avaitFocus) icone.focus({ preventScroll: true });
  }
  redessiner();
  icone.focus({ preventScroll: true });
  for (let i = 0; i < 2; i++) {
    const ev = Object.assign(new Event('keydown', { cancelable: true }), { key: 'ArrowRight', altKey: true });
    icone.dispatchEvent(ev);
    assert.equal(ev.defaultPrevented, true);
  }
  assert.equal(it.col, 6);
  assert.equal(focus, icone);
  assert.equal(scrollLeft, 30);
  assert.equal(annonce.textContent, 'Déplacé en colonne 7, ligne 1.');
  assert.equal(msg.textContent, '');
  icone.dispatchEvent(Object.assign(new Event('keydown', { cancelable: true }), { key: 'ArrowUp', altKey: true }));
  assert.equal(it.lig, 0);
  assert.equal(msg.textContent, 'Case indisponible.');
});

function domGlissement(t) {
  const document = documentFactice(t);
  const cadre = { left: 0, right: 390, top: 0, bottom: 500, width: 390, height: 500 };
  const source = new Noeud('a');
  const pages = new Noeud('div');
  const points = new Noeud('div');
  const ecran = new Noeud('div');
  const dock = new Noeud('div');
  ecran.classList.add('grille-compacte');
  dock.hidden = true;
  dock.querySelector = () => null;
  dock.querySelectorAll = () => [];
  dock.getBoundingClientRect = () => ({ left: 80, right: 310, top: 560, bottom: 610 });
  document.body = new Noeud('body');
  document.body.classList.add('edition');
  document.body.classList.add('reduire-animations');
  const noeud = (tag) => Object.assign(new Noeud(tag), { style: {}, remove() {}, getBoundingClientRect: () => cadre });
  document.createElement = noeud;
  document.getElementById = (id) => ({ pages, points, ecran, dock })[id];
  Object.assign(pages, {
    clientWidth: 390, scrollLeft: 0, getBoundingClientRect: () => cadre,
    querySelector: () => null, querySelectorAll: () => pages.children,
    scrollTo: ({ left }) => { pages.scrollLeft = left; }, setPointerCapture() {}, hasPointerCapture: () => false,
  });
  for (const i of [0, 1]) {
    const pg = noeud('section');
    Object.assign(pg, {
      dataset: { p: String(i) }, scrollLeft: 0, scrollTop: 0, clientWidth: 390, scrollWidth: 456,
      clientHeight: 500, scrollHeight: 500, querySelectorAll: () => [], contains: () => false,
      scrollBy: ({ left }) => { pg.scrollLeft = Math.min(66, Math.max(0, pg.scrollLeft + left)); },
      getBoundingClientRect: () => ({ left: i * 390 - pages.scrollLeft, right: (i + 1) * 390 - pages.scrollLeft }),
    });
    pages.append(pg);
  }
  source.getBoundingClientRect = () => ({ left: 300, top: 80, width: 60, height: 60 });
  source.cloneNode = () => Object.assign(noeud('a'), { removeAttribute() {}, querySelectorAll: () => [] });
  const globaux = { addEventListener() {}, dispatchEvent() {}, getComputedStyle: () => ({
    gridTemplateColumns: '60px', gridTemplateRows: '60px', columnGap: '0px', rowGap: '0px',
  }) };
  for (const [nom, valeur] of Object.entries(globaux)) {
    Object.defineProperty(globalThis, nom, { configurable: true, value: valeur });
    t.after(() => Reflect.deleteProperty(globalThis, nom));
  }
  return { document, source, pages, dock };
}

test('un glisser tactile au bord change de page après avoir atteint la fin du défilement interne', (t) => {
  t.mock.timers.enable({ apis: ['setTimeout', 'setInterval'] });
  const { document, source, pages } = domGlissement(t);
  const it = { type: 'app', id: 'atlas', col: 5, lig: 1, w: 1, h: 1 };
  const modele = { pages: [{ elements: [it] }, { elements: [] }] }, etat = {};
  const { commencerGlisser } = creerGlissement({
    F: () => modele, cfg: () => ({ cols: 14, lignes: 8 }), msg: {}, etat,
    pageEstPrivee: () => false, estElementPrive: () => false, planifier: () => null,
  });
  const pointeur = { pointerId: 1, pointerType: 'touch', clientX: 310, clientY: 100 };
  commencerGlisser(source, { kind: 'page', p: 0, type: it.type, id: it.id }, pointeur);
  try {
    document.dispatchEvent(Object.assign(new Event('pointermove'), { ...pointeur, clientX: 380 }));
    t.mock.timers.tick(60);
    assert.equal(pages.children[0].scrollLeft, 22);
    assert.equal(pages.scrollLeft, 0);
    t.mock.timers.tick(60);
    t.mock.timers.tick(60);
    assert.equal(pages.children[0].scrollLeft, 66);
    t.mock.timers.tick(499);
    assert.equal(pages.scrollLeft, 0);
    t.mock.timers.tick(1);
    assert.equal(pages.scrollLeft, 390);
  } finally {
    etat.annulerGlisser?.();
  }
});


const manifestes = new Map(['modules', 'distribution'].flatMap((dossier) =>
  [...lireManifestesModules(fileURLToPath(new URL(`../${dossier}/`, import.meta.url)))]));
test('les apps intégrées de la Bibliothèque partagent le glisser vers le Dock et le retrait des apps ordinaires', async (t) => {
  const document = documentFactice(t);
  document.querySelectorAll = () => [];
  definirModules([...manifestes.keys()]);
  definirInterfacesModules(interfacesDesModules(manifestes, manifestes.keys()));
  definirExtensionsModules(Object.fromEntries([...manifestes].filter(([, m]) => m.interfacePrivee)
    .map(([id, m]) => [id, m.interfacePrivee])));
  t.after(() => {
    definirModules([]); definirInterfacesModules(null);
    const avant = globalThis.document;
    globalThis.document = document; definirExtensionsModules(null);
    if (avant) globalThis.document = avant; else delete globalThis.document;
  });
  const catalogue = () => new Map(appsNativesVisibles({ session: true, privees: true }));
  assert.ok(catalogue().has('systeme:musique') && catalogue().has('systeme:actualites'));
  const editeur = readFileSync(new URL('../web/admin/editeur.js', import.meta.url), 'utf8');
  const bouton = editeur.match(/^      if \(type !== 'dossier'.*Retirer de la page.*$/m)?.[0];
  assert.ok(bouton);
  for (const [cle] of catalogue()) {
    const id = cle.slice(8);
    if (['reglages', 'appstore'].includes(id)) continue;
    await t.test(id, (t) => {
      t.mock.timers.enable({ apis: ['setTimeout'] });
      const { document, source, dock } = domGlissement(t);
      dock.hidden = false;
      const dossierDonnees = mkdtempSync(join(tmpdir(), 'iportail-dock-'));
      t.after(() => rmSync(dossierDonnees, { recursive: true, force: true }));
      const options = { dossierDonnees, manifestes, fichierDefaut: new URL('../data/disposition.defaut.json', import.meta.url), journal() {} };
      const stockage = creerStockage(options);
      const modele = structuredClone(stockage.lire());
      const prive = manifestes.get(id).portee === 'privee';
      const it = { type: 'systeme', id, col: 0, lig: 0, w: 1, h: 1 };
      modele.pages = [{ id: 'accueil', elements: prive ? [] : [it] }, { id: 'privee', prive: true, elements: prive ? [it] : [] }];
      modele.profils = [];
      modele.dock = ['reglages'];
      source.dataset = { type: it.type, id: it.id };
      const p = Number(prive), msg = {}, annonce = {}, etat = {};
      const optionsEditeur = { F: () => modele, cfg: () => ({ cols: 14, lignes: 7, dockMax: 5 }), msg, annonce, etat,
        marquer() { msg.textContent = ''; annonce.textContent = ''; }, redessiner() {} };
      const placement = creerPlacement(optionsEditeur);
      const { activerGlisser, commencerGlisser, retirerPlacement } = creerGlissement({ ...optionsEditeur, ...placement });
      source.closest = () => null;
      activerGlisser(source, { kind: 'page', p, ...source.dataset });
      const base = { pointerId: 1, pointerType: id === 'actualites' ? 'mouse' : 'touch', isPrimary: true, button: 0 };
      const deposer = (y) => {
        for (const type of ['pointermove', 'pointerup']) document.dispatchEvent(Object.assign(new Event(type), base, { clientX: 200, clientY: y }));
        t.mock.timers.tick(0);
      };
      const glisserVersDock = () => {
        source.dispatchEvent(Object.assign(new Event('pointerdown'), base, { clientX: 310, clientY: 100 }));
        deposer(580);
      };
      if (id === 'musique') {
        const plein = ['exemple-a', 'exemple-b', 'exemple-c', 'exemple-d', 'reglages'];
        modele.dock = plein;
        glisserVersDock();
        assert.match(msg.textContent, /quatre apps/);
        assert.equal(modele.dock, plein);
        assert.equal(modele.pages[p].elements[0], it);
        modele.dock = ['reglages'];
      }
      glisserVersDock();
      if (prive) {
        assert.match(msg.textContent, /apps publiques/);
        assert.equal(modele.pages[p].elements[0], it);
        const refus = stockage.ecrire({ ...modele, dock: [cle, 'reglages'] });
        assert.equal(refus.ok, false);
        assert.match(refus.erreurs.join(' '), /exige une page privée/);
      } else {
        assert.deepEqual(modele.dock, [cle, 'reglages']);
        assert.equal(modele.pages[p].elements.length, 0);
        const ecriture = stockage.ecrire(modele);
        assert.equal(ecriture.ok, true, ecriture.erreurs?.join(' | '));
        const relue = creerStockage(options).lire();
        assert.ok(relue.dock.includes(cle));
        assert.ok(projectionPublique(relue).dock.includes(cle));
        modele.rev = relue.rev;
        commencerGlisser(source, { kind: 'dock', ...source.dataset }, { ...base, clientX: 200, clientY: 580 });
        deposer(100);
        assert.ok(!modele.dock.includes(cle));
        assert.deepEqual(modele.pages[p].elements.map(({ type, id }) => [type, id]), [['systeme', id]]);
        assert.match(annonce.textContent, /Placé sur la page 1/);
        assert.equal(msg.textContent, '');
        const retour = stockage.ecrire(modele);
        assert.equal(retour.ok, true, retour.erreurs?.join(' | '));
        assert.ok(creerStockage(options).lire().pages[p].elements.some((e) => e.type === 'systeme' && e.id === id));
        modele.rev = retour.disposition.rev;
      }
      runInNewContext(bouton, { n: source, p, type: it.type, id, retirerPlacement, el: (_tag, attrs) => {
        const bouton = document.createElement('button');
        bouton.setAttribute('aria-label', attrs['aria-label']);
        bouton.addEventListener('click', attrs.onclick);
        return bouton;
      } });
      assert.equal(source.children[0]?.getAttribute('aria-label'), 'Retirer de la page');
      source.children[0].dispatchEvent(new Event('click'));
      const retrait = stockage.ecrire(modele);
      assert.equal(retrait.ok, true, retrait.erreurs?.join(' | '));
      assert.ok(!creerStockage(options).lire().pages.some((page) => page.elements.some((e) => e.id === id)));
      assert.ok(catalogue().has(cle));
    });
  }
});

test('#948 : la nouvelle taille repousse les voisins dans la page sans modifier la disposition', async () => {
  const { planTailleWidget, taillesContextuelles } = await import('../web/admin/editeur-formats.js');
  const horloge = { type: 'widget', id: 'meteo', col: 0, lig: 0, w: 2, h: 2 };
  const voisin = { type: 'app', id: 'voisin', col: 2, lig: 0, w: 1, h: 1 };
  const page = { elements: [horloge, voisin] };
  const plan = planTailleWidget(page, horloge, 4, 2, { cols: 6, lignes: 2 });
  assert.equal(plan[0].element, horloge);
  assert.notEqual(plan.find(({ element }) => element === voisin).col, voisin.col);
  assert.deepEqual(page.elements.map(({ col, w }) => [col, w]), [[0, 2], [2, 1]]);
  assert.equal(planTailleWidget(page, horloge, 4, 2, { cols: 4, lignes: 2 }), null);
  const elements = [horloge, ...Array.from({ length: 108 }, (_, i) => {
    const n = [0, 1, 14, 15].reduce((x, reserve) => x >= reserve ? x + 1 : x, i);
    return { type: 'app', id: 'app-' + i, col: n % 14, lig: Math.floor(n / 14), w: 1, h: 1 };
  })];
  const modele = { pages: [{ elements }], widgets: { meteo: { type: 'meteo', config: {} } } };
  const tailles = taillesContextuelles(modele, { p: 0, type: 'widget', id: 'meteo' });
  assert.deepEqual(tailles.map(({ coche, indisponible }) => [coche, indisponible]), [[true, false], [false, true], [false, true]]);
});
