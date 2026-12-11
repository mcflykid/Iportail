import assert from 'node:assert/strict';
import { registerHooks } from 'node:module';
import { setImmediate } from 'node:timers/promises';
import test from 'node:test';

const dom = new URL('../../../web/public/dom.js', import.meta.url).href;
const socle = 'data:text/javascript,' + encodeURIComponent(`export { el, svg } from '/app/dom.js';
  export const restaurerFenetre = () => false, fermerFenetreReduite = () => {}, equiperFenetre = () => {},
    chargerFeuilleModule = async () => {}, actionBarre = () => null, equiperBarreApp = (barre, { centre }) => { barre.append(centre); return barre; },
    lireCsrf = () => globalThis.sessionMusique, api = (...args) => globalThis.apiMusique(...args),
    lireSource = async (chemin) => (await fetch(chemin)).json(), surveillerSource = () => {},
    auNettoyage = (fn) => globalThis.nettoyagesMusique.push(fn), marquerReleve = () => {}, RELEVE = Symbol();`);

class Element extends EventTarget {
  children = [];
  dataset = {};
  attributs = new Map();
  classList = { add: (nom) => { this.className = [this.className, nom].filter(Boolean).join(' '); }, contains: (nom) => this.className?.split(' ').includes(nom) };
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
  load() {}
  pause() { this.paused = true; }
  close() { this.open = false; this.dispatchEvent(new Event('close')); }
  clic() { this.dispatchEvent(new Event('click')); }
}

const evenements = new EventTarget();
async function portail(t, sessionMusique = null) {
  const document = Object.assign(new EventTarget(), { body: new Element('body'), createElement: (tag) => new Element(tag),
    createElementNS: (_espace, tag) => new Element(tag), querySelector: () => [...document.body.parcourir()].find(e => e.open) });
  const globals = { document, CSS: { escape: (s) => s }, requestAnimationFrame: () => {}, addEventListener: evenements.addEventListener.bind(evenements),
    dispatchEvent: evenements.dispatchEvent.bind(evenements), sessionMusique, nettoyagesMusique: [],
    IntersectionObserver: class { observe() {} unobserve() {} disconnect() {} } };
  Object.assign(globalThis, globals);
  const chemins = new Map([['/app/socle.js', socle], ['/app/dom.js', dom]]);
  const hooks = registerHooks({ resolve: (id, contexte, suite) => chemins.has(id)
    ? { shortCircuit: true, url: chemins.get(id) } : suite(id, contexte) });
  try {
    const { ouvrirApp } = await import('../portail/musique.js');
    const { lecteur, lireAuHasard } = await import('../portail/lecteur.js');
    const { monter } = await import('../portail/widgets/musique.js');
    t.after(() => {
      for (const nettoyer of globals.nettoyagesMusique) nettoyer();
      lecteur.vue = null;
      lecteur.arreter();
      lecteur.audio = null;
      for (const cle of Object.keys(globals)) delete globalThis[cle];
      lecteur.file.aleatoire(false);
      lecteur.file.repetition('non');
    });
    return { ouvrirApp, lecteur, lireAuHasard, monter };
  } finally { hooks.deregister(); }
}

test('Musique : la fin d’un morceau conserve le bouton de pagination et son focus', async (t) => {
  const { ouvrirApp } = await portail(t);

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

const morceaux = (...ids) => ids.map(id => ({ id, titre: 'Piste ' + id, artiste: 'Artiste fictif', albumId: 'album-' + id }));

for (const repetition of ['non', 'tout']) {
  test('Musique : la lecture attend la page suivante, répétition ' + repetition, async t => {
    const { lecteur } = await portail(t);
    const page = Promise.withResolvers();
    let appels = 0;
    lecteur.file.repetition(repetition);
    lecteur.jouer({ prive: false, titres: morceaux('a'), source: { suite: () => ++appels === 1 ? page.promise : Promise.resolve([]) } });
    lecteur.audio.ended = true;
    lecteur.audio.dispatchEvent(new Event('ended'));
    page.resolve(morceaux('a', 'b'));
    await setImmediate();
    assert.equal(lecteur.lecture.id, 'b');
  });
}

test('Musique : un tirage tardif respecte la nouvelle file et la perte de session', async t => {
  const { lecteur, lireAuHasard } = await portail(t, 'session-fictive');
  t.after(() => { delete globalThis.apiMusique; });
  for (const evenement of ['fin-session-privee', 'fermer-editeur-verrou', 'session-expiree', 'nouvelle-file']) {
    const reponse = Promise.withResolvers();
    globalThis.apiMusique = () => reponse.promise;
    lecteur.jouer({ prive: false, titres: morceaux('publique') });
    const tirage = lireAuHasard(true);
    if (evenement === 'nouvelle-file') lecteur.jouer({ prive: false, titres: morceaux('autre') });
    else dispatchEvent(new Event(evenement));
    reponse.resolve({ ok: true, donnees: { titres: morceaux('privee') } });
    await tirage;
    assert.equal(lecteur.lecture.id, evenement === 'nouvelle-file' ? 'autre' : 'publique', evenement);
  }
});

test('Musique : widgets publics et privés en session, trois tailles et ouverture du bon album', async t => {
  const { lecteur, monter, ouvrirApp } = await portail(t, 'session-fictive');
  const albums = Array.from({ length: 6 }, (_, i) => ({ id: 'public-' + i, titre: 'Album ' + i,
    artisteId: 'artiste-public', artiste: 'Artiste fictif', image: false }));
  const chemins = [];
  t.mock.method(globalThis, 'fetch', async chemin => {
    chemins.push(chemin);
    if (chemin.endsWith('recents')) return Response.json({ albums });
    if (chemin.endsWith('bibliotheque')) return Response.json({ artistes: [{ id: 'artiste-public', nom: 'Artiste fictif' }] });
    if (chemin.endsWith('artistes/artiste-public')) return Response.json({ albums, apparitions: [], titres: [] });
    assert.equal(chemin, '/api/musique/albums/public-2');
    return Response.json({ titres: [] });
  });
  const carte = (w, h, pagePrivee) => {
    const noeud = new Element('section');
    document.body.append(noeud);
    monter(noeud, {}, { w, h, sourcesPrivees: true, pagePrivee, rafraichir: false });
    return noeud;
  };
  lecteur.jouer({ prive: true, titres: morceaux('confidentielle', 'suivante') });
  const publiques = [[2, 2], [4, 2], [4, 4]].map(([w, h]) => carte(w, h, false));
  const privee = carte(4, 2, true);
  await setImmediate();
  assert.deepEqual(chemins, [...Array(3).fill('/api/musique/recents'), '/admin/api/prive/musique/recents']);
  for (const [i, noeud] of publiques.entries()) {
    assert.ok(noeud.querySelector('.mus-w-lecture').hidden);
    assert.ok(!noeud.querySelector('.mus-w-titre').textContent);
    assert.equal(noeud.querySelector('.piste').querySelectorAll('figure').length, [1, 3, 6][i]);
    noeud.querySelector('.mus-w-principale').clic();
    assert.equal(lecteur.audio.paused, false);
    const hasard = i === 2 ? noeud.children.find(n => n.classList.contains('mus-w-action')) : noeud.querySelector('.mus-w-hasard');
    assert.equal(hasard.disabled, true);
    hasard.clic();
  }
  await setImmediate();
  assert.equal(chemins.length, 4);
  assert.equal(privee.querySelector('.mus-w-titre').textContent, 'Piste confidentielle');
  publiques[1].querySelector('[data-album="public-2"]').clic();
  const fenetre = ouvrirApp();
  await setImmediate();
  assert.equal(chemins.at(-1), '/api/musique/albums/public-2');
  assert.equal(fenetre.querySelector('.mus-lecteur-titre').textContent, 'Aucune lecture');
  dispatchEvent(new Event('fermer-editeur-verrou'));
  assert.equal(lecteur.lecture, null);
  assert.ok(privee.querySelector('.mus-w-lecture').hidden);
  assert.ok(!privee.querySelector('.mus-w-titre').textContent);
});

test('Musique : le diagnostic de l’ancien flux laisse jouer la nouvelle file privée', async t => {
  const { lecteur } = await portail(t, 'session-fictive');
  const diagnostic = Promise.withResolvers();
  let options;
  t.mock.method(globalThis, 'fetch', (_url, demande) => { options = demande; return diagnostic.promise; });
  globalThis.MediaError = { MEDIA_ERR_SRC_NOT_SUPPORTED: 4 };
  t.after(() => { delete globalThis.MediaError; });
  lecteur.jouer({ prive: false, titres: morceaux('ancienne') });
  lecteur.audio.setAttribute('src', lecteur.audio.src);
  lecteur.audio.error = { code: 4 };
  lecteur.audio.dispatchEvent(new Event('error'));
  lecteur.jouer({ prive: true, titres: morceaux('nouvelle') });
  diagnostic.resolve(new Response(null, { status: 401 }));
  await setImmediate();
  assert.equal(lecteur.lecture?.id, 'nouvelle');
  assert.equal(options.headers.Range, 'bytes=0-0');
});

test('Musique : la vue Titres conserve artiste et album en compact, et déduplique les pages', async t => {
  const { ouvrirApp } = await portail(t);
  let pageSuivante;
  globalThis.IntersectionObserver = class {
    constructor(rappel, options) { if (options?.root) pageSuivante = () => rappel([{ isIntersecting: true }]); }
    observe() {} unobserve() {} disconnect() {}
  };
  const page = (...ids) => morceaux(...ids).map(t => ({ ...t, album: 'Album fictif' }));
  const positions = [];
  t.mock.method(globalThis, 'fetch', async chemin => {
    if (chemin.endsWith('bibliotheque')) return Response.json({ artistes: [] });
    const debut = Number(new URL(chemin, 'http://portail.test').searchParams.get('debut'));
    positions.push(debut);
    return Response.json({ total: 5, titres: debut === 0 ? page('a', 'b') : debut === 2 ? page('b', 'c') : page('d') });
  });
  const fenetre = ouvrirApp();
  fenetre.querySelector('[data-mode="titres"]').clic();
  await setImmediate();
  for (let i = 0; i < 3; i++) { pageSuivante(); await setImmediate(); }
  assert.deepEqual(positions, [0, 2, 4]);
  const lignes = fenetre.querySelectorAll('.mus-rangee');
  assert.deepEqual(lignes.map(ligne => ligne.dataset.titre), ['a', 'b', 'c', 'd']);
  assert.ok([...lignes[0].querySelector('.mus-titre-texte').parcourir()].some(n => n.textContent?.includes('Album fictif')));
});

test('Musique : une nouvelle file reste intacte quand l’ancienne pagination se termine', async t => {
  const { lecteur } = await portail(t);
  const page = Promise.withResolvers();
  lecteur.jouer({ prive: false, titres: morceaux('ancienne'), source: { suite: () => page.promise } });
  lecteur.audio.ended = true;
  lecteur.audio.dispatchEvent(new Event('ended'));
  lecteur.jouer({ prive: false, titres: morceaux('nouvelle', 'suite') });
  page.resolve(morceaux('obsolete'));
  await setImmediate();
  assert.equal(lecteur.lecture.id, 'nouvelle');
  assert.equal(lecteur.file.suivant().id, 'suite');
  assert.equal(lecteur.file.suivant(), null);
});

test('Musique : les trois formats suivent une écoute publique et reviennent aux états de repos', async t => {
  const { lecteur, monter } = await portail(t, 'essai');
  const albums = Array.from({ length: 6 }, (_, i) => ({ id: 'album-' + i, titre: 'Album fictif ' + i, image: false }));
  let disponibles = albums;
  t.mock.method(globalThis, 'fetch', async chemin => {
    assert.equal(chemin, '/api/musique/recents');
    if (!disponibles) throw new Error('Collecte indisponible');
    return Response.json({ albums: disponibles });
  });
  const monterCarte = (w, h) => {
    const carte = new Element('section');
    document.body.append(carte);
    monter(carte, {}, { w, h, pagePrivee: true, sourcesPrivees: true, rafraichir: false });
    return carte;
  };
  const cartes = [[2, 2], [4, 2], [4, 4]].map(([w, h]) => monterCarte(w, h));
  await setImmediate();
  lecteur.jouer({ prive: false, titres: morceaux('premiere', 'seconde') });
  for (const carte of cartes) {
    assert.equal(carte.querySelector('.mus-w-lecture').hidden, false);
    assert.equal(carte.querySelector('.mus-w-titre').textContent, 'Piste premiere');
    if (carte.dataset.format === 'petit') {
      assert.ok(!carte.querySelector('.mus-w-pochette'));
      assert.ok(!carte.querySelector('.mus-w-artiste'));
    } else assert.ok(carte.querySelector('.mus-w-pochette').querySelector('.mus-repli'));
  }
  assert.equal(cartes[2].querySelector('.mus-w-recents').querySelectorAll('figure').length, 4);
  cartes[0].querySelector('.mus-w-principale').clic();
  assert.equal(lecteur.audio.paused, true);
  cartes[1].querySelector('[aria-label="Titre suivant"]').clic();
  assert.equal(lecteur.lecture.id, 'seconde');
  dispatchEvent(new Event('fin-session-privee'));
  assert.equal(lecteur.lecture.id, 'seconde');
  lecteur.arreter();
  disponibles = [];
  const vide = monterCarte(2, 2);
  await setImmediate();
  assert.equal(vide.querySelector('.media-message').textContent, 'Aucun ajout récent');
  disponibles = null;
  const indisponible = monterCarte(4, 2);
  await setImmediate();
  assert.equal(indisponible.querySelector('.media-message').textContent, 'Indisponible pour le moment');
});

test('Musique : un tirage filtré abandonné laisse la nouvelle sélection jouer sans annonce d’échec', async t => {
  const { ouvrirApp, lecteur } = await portail(t);
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const lot = Promise.withResolvers();
  let recherches = 0;
  t.mock.method(globalThis, 'fetch', async chemin => {
    if (chemin.endsWith('bibliotheque')) return Response.json({ artistes: [] });
    if (chemin.includes('q=mot') && ++recherches === 2) return lot.promise;
    return Response.json({ titres: morceaux('a', 'b'), total: 2 });
  });
  const annonces = [];
  globalThis.requestAnimationFrame = fn => { annonces.push(fn); };
  const fenetre = ouvrirApp();
  fenetre.querySelector('[data-mode="titres"]').clic();
  await setImmediate();
  const vue = fenetre.querySelector('.mus-vue-titres');
  const recherche = vue.querySelector('.mus-recherche');
  recherche.value = 'mot';
  recherche.dispatchEvent(new Event('input'));
  t.mock.timers.tick(250);
  await setImmediate();
  vue.querySelector('.mus-bouton-doux').clic();
  vue.querySelector('[data-titre="b"]').clic();
  lot.resolve(Response.json({ titres: morceaux('perime'), total: 1 }));
  await setImmediate();
  assert.equal(lecteur.lecture.id, 'b');
  assert.equal(lecteur.file.estAleatoire(), false);
  for (const annoncer of annonces) annoncer();
  assert.equal(fenetre.querySelector('[aria-live="polite"]').textContent, 'Lecture : Piste b');
});

test('Musique : un album récent reste ouvrable sans artiste ou en dehors de sa fiche', async t => {
  const { lecteur, ouvrirApp } = await portail(t);
  const album = { id: 'album-recent', titre: 'Album récent fictif', artiste: 'Artiste fictif' };
  const chemins = [];
  t.mock.method(globalThis, 'fetch', async chemin => {
    chemins.push(chemin);
    if (chemin.endsWith('bibliotheque')) return Response.json({ artistes: [] });
    if (chemin.includes('artistes/')) return Response.json({ albums: [{ ...album, id: 'autre' }], apparitions: [], titres: [] });
    return Response.json({ titres: morceaux('piste-recente') });
  });
  for (const artisteId of [null, 'artiste-fictif']) {
    lecteur.albumDemande = { album: { ...album, artisteId }, prive: false };
    const fenetre = ouvrirApp();
    await setImmediate();
    assert.equal(chemins.at(-1), '/api/musique/albums/album-recent');
    assert.ok(fenetre.querySelector('.mus-album-detail').querySelector('[data-titre="piste-recente"]'));
    fenetre.close();
  }
});
