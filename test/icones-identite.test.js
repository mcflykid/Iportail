import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import * as modules from 'node:module';
import test from 'node:test';
import { valider } from '../server/disposition.js';
import { lireManifestesModules } from '../server/prive/modules.js';
import { fileURLToPath } from 'node:url';

const racine = new URL('../', import.meta.url);
// Le serveur mappe /app/ sur web/public. Le test charge les mêmes modules sans ouvrir de port.
function resoudre(id, contexte, suivant, racine) {
  return suivant(id.startsWith('/app/') ? new URL('web/public/' + id.slice(5), racine).href : id, contexte);
}
if (!modules.registerHooks?.({ resolve: (...args) => resoudre(...args, racine) })) {
  modules.register('data:text/javascript,' + encodeURIComponent(`
    ${resoudre}
    export const resolve = (...args) => resoudre(...args, ${JSON.stringify(racine.href)});
  `), import.meta.url);
}

const { creerCatalogue } = await import('../web/admin/catalogue-apps.js');
const { definirExtensionsModules } = await import('../web/public/extensions-modules.js');
const { rendre } = await import('../web/public/affichage.js');
const { definirModules, SANS_ICONE } = await import('../web/public/modules-apps.js');

class Noeud extends EventTarget {
  constructor(tag) { super(); this.tag = tag; }
  enfants = [];
  attributs = {};
  dataset = {};
  value = '';
  removeAttribute(nom) { delete this.attributs[nom]; }
  className = '';
  style = { setProperty() {} };
  classList = {
    contains: (nom) => this.className.split(' ').includes(nom),
    toggle: (nom, actif) => {
      const classes = new Set(this.className.split(' ').filter(Boolean));
      if (actif) classes.add(nom); else classes.delete(nom);
      this.className = [...classes].join(' ');
    },
    add: (nom) => this.classList.toggle(nom, true),
    remove: (nom) => this.classList.toggle(nom, false),
  };
  setAttribute(nom, valeur) {
    this.attributs[nom] = valeur;
    if (nom.startsWith('data-')) this.dataset[nom.slice(5).replace(/-([a-z])/g, (_, c) => c.toUpperCase())] = valeur;
  }
  append(...enfants) { this.enfants.push(...enfants); }
  replaceChildren(...enfants) { this.enfants = enfants; }
  get children() { return this.enfants; }
  get firstElementChild() { return this.enfants[0] ?? null; }
  get childElementCount() { return this.enfants.length; }
  lister() { return [this, ...this.enfants.flatMap((n) => n.lister?.() ?? [])]; }
  contains(noeud) { return this.lister().includes(noeud); }
  querySelectorAll(selecteur) {
    const [, balise, classe, attribut] = /^(\w+)?(?:\.([\w-]+))?(?:\[([\w-]+)\])?$/.exec(selecteur) ?? [];
    return this.lister().slice(1).filter((n) => (!balise || n.tag === balise)
      && (!classe || n.classList.contains(classe)) && (!attribut || Object.hasOwn(n.attributs, attribut)));
  }
  querySelector(selecteur) { return this.querySelectorAll(selecteur)[0] ?? null; }
}

const lire = (chemin) => readFileSync(new URL(chemin, racine));
function lireRessource(fichier, contexte) {
  try {
    return lire(fichier);
  } catch (cause) {
    throw new Error(`${contexte} · fichier illisible ${fichier}`, { cause });
  }
}
const index = JSON.parse(lire('distribution/catalogue.json'));
const manifestes = new Map(['modules', 'distribution'].flatMap((dossier) =>
  [...lireManifestesModules(fileURLToPath(new URL(dossier, racine)))].filter(([id]) =>
    dossier === 'modules' || index.paquets.some((paquet) => paquet.id === id))));

test('les fiches, les placements Accueil et le Dock résolvent l’identité des apps livrées en clair et sombre', async (t) => {
  const document = new Noeud('document');
  const body = new Noeud('body');
  const zones = Object.fromEntries(['ecran', 'pages', 'dock', 'points'].map((id) => [id, new Noeud('div')]));
  for (const zone of Object.values(zones)) Object.assign(zone, { clientWidth: 1280, clientHeight: 800, scrollLeft: 0 });
  body.append(...Object.values(zones));
  document.append(body);
  Object.assign(document, { body, createElement: (tag) => new Noeud(tag),
    createElementNS: (_, tag) => new Noeud(tag), getElementById: (id) => zones[id] ?? null });
  const observateurs = [];
  t.mock.method(globalThis, 'fetch', async (url) => {
    assert.equal(url, '/admin/api/prive/catalogue-apps');
    return Response.json({ apps: Array.from(manifestes, ([id, meta]) => ({ ...meta.fiche, id, statut: 'active', actions: [], dependants: [] })) });
  });
  const fenetre = { innerWidth: 1280, innerHeight: 800, getComputedStyle: () => ({
    gridTemplateColumns: '76px', gridTemplateRows: '66px', columnGap: '13px', rowGap: '24px',
  }) };
  Object.assign(globalThis, fenetre);
  t.after(() => { for (const nom of Object.keys(fenetre)) delete globalThis[nom]; });
  globalThis.document = document;
  globalThis.dispatchEvent = document.dispatchEvent.bind(document);
  globalThis.MutationObserver = class { constructor(rappel) { observateurs.push(rappel); } observe() {} };
  t.after(() => { delete globalThis.dispatchEvent; delete globalThis.document; delete globalThis.MutationObserver; definirModules([]); });

  definirModules([...manifestes.keys()]);
  definirExtensionsModules(Object.fromEntries([...manifestes].filter(([, m]) => m.interfacePrivee)
    .map(([id, m]) => [id, m.interfacePrivee])));
  const catalogue = creerCatalogue({ ligne() {}, groupe() {}, modele: () => ({}) });
  assert.equal(await catalogue.charger(), 'ok');
  for (const { id } of index.paquets) assert.ok(manifestes.has(id), `manifeste distribué absent · ${id}`);
  const pagePublique = { id: 'public', elements: [{ id: 'reglages', type: 'systeme', lig: 0, col: 0, w: 1, h: 1 }] };
  for (const [id, meta] of manifestes) {
    await t.test(id, () => {
      body.dataset.icones = 'clair';
      const [fiche] = catalogue.fiche(id, {});
      body.append(fiche);
      const nom = meta.fiche.nom;
      assert.equal(fiche.querySelector('h3').textContent, nom);
      const brut = {
        apps: {}, dock: [], dossiers: {}, widgets: {},
        pages: [
          pagePublique,
          { id: 'essai', prive: true, elements: [{ id, type: 'systeme', lig: 0, col: 0, w: 1, h: 1 }] },
        ],
        reglages: { equipements: { synology: 'Stockage fictif' }, dock: { bibliotheque: false } },
      };
      const validation = valider(brut, { manifestes });
      assert.equal(validation.ok, true, validation.erreurs?.join(' | '));
      rendre(validation.disposition, { privees: true, masquees: new Set() });
      const accueil = zones.pages.querySelectorAll('[data-id]').find((noeud) => noeud.dataset.id === id);
      const dock = zones.dock.children.find((noeud) => noeud.dataset.dock === id);
      assert.equal(Boolean(accueil), id !== 'appstore' && !SANS_ICONE.has(id), `${id} · Accueil · placement`);
      assert.equal(Boolean(dock), id === 'appstore', `${id} · Dock · placement fixe`);
      if (id !== 'appstore') {
        const poseDock = valider({ ...brut, dock: [id] }, { manifestes });
        assert.ok(!poseDock.ok || !poseDock.disposition.dock.includes(id), `${id} · Dock · placement natif inattendu`);
      }
      const lanceur = accueil ?? dock;
      const surface = accueil ? 'Accueil' : 'Dock';
      if (lanceur) assert.equal(lanceur.attributs['aria-label'], id === 'synology' ? 'Stockage fictif' : nom, `${id} · ${surface} · nom`);
      for (const theme of ['clair', 'sombre']) {
        body.dataset.icones = theme;
        for (const notifier of observateurs) notifier();
        const dossier = ['actualites', 'calendrier', 'maison', 'fichiers'].includes(id) ? 'systeme' : 'apps';
        const attendu = `/assets/icons-v2/${dossier}/${id}${theme === 'sombre' ? '-sombre' : ''}-180.png`;
        for (const [nomSurface, noeud] of [['Boutique', fiche], ...(lanceur ? [[surface, lanceur]] : [])]) {
          const contexte = `${id} · ${nomSurface} · ${theme}`;
          if (id === 'calendrier') {
            assert.ok(noeud.querySelector('.cal-icone'), contexte);
            assert.equal(noeud.querySelector('img'), null, contexte);
            continue;
          }
          const image = noeud.querySelector('img');
          assert.equal(image?.src ?? image?.attributs.src, attendu, contexte);
          const png = lireRessource(attendu.slice(1), contexte);
          assert.equal(png.toString('ascii', 12, 16), 'IHDR', contexte);
          assert.deepEqual([png.readUInt32BE(16), png.readUInt32BE(20)], [180, 180], contexte);
        }
      }
      if (id === 'calendrier') {
        for (const noeud of [fiche, lanceur]) {
          assert.match(noeud.querySelector('b').textContent, /^(?:[1-9]|[12][0-9]|3[01])$/);
          assert.ok(noeud.querySelector('small').textContent);
        }
      }
    });
  }
  await t.test('un raccourci web conserve son titre et son icône choisis dans le Dock', () => {
    const icone = '/assets/icons/lidarr.svg';
    const label = 'Bibliothèque fictive';
    const validation = valider({
      apps: { essai: { label, icone, href: 'https://exemple.invalid/' } },
      dock: ['essai'], pages: [pagePublique],
    }, { manifestes });
    assert.equal(validation.ok, true, validation.erreurs?.join(' | '));
    rendre(validation.disposition, { privees: true, masquees: new Set() });
    const raccourci = zones.dock.children.find((noeud) => noeud.dataset.dock === 'essai');
    assert.equal(raccourci?.attributs['aria-label'], label);
    for (const theme of ['clair', 'sombre']) {
      body.dataset.icones = theme;
      for (const notifier of observateurs) notifier();
      const image = raccourci.querySelector('img');
      assert.equal(image.src ?? image.attributs.src, icone, theme);
    }
  });
});
