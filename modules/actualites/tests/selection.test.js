import assert from 'node:assert/strict';
import { registerHooks } from 'node:module';
import { setImmediate } from 'node:timers/promises';
import test from 'node:test';
import { setCsrf } from '../../../web/public/connexion.js';

class Element extends EventTarget {
  enfants = [];
  attributs = {};
  dataset = {};
  value = '';
  style = { removeProperty() {} };
  classe = new Set();
  classList = { add: (...noms) => noms.forEach((nom) => this.classe.add(nom)), contains: (nom) => this.classe.has(nom) };

  constructor(balise) { super(); this.balise = balise; }
  set className(noms) { this.classe = new Set(noms.split(' ')); }
  set textContent(texte) { this.replaceChildren(texte); }
  get textContent() { return this.enfants.map((e) => e.textContent ?? e).join(''); }
  setAttribute(nom, valeur) {
    this.attributs[nom] = valeur;
    if (['id', 'value'].includes(nom)) this[nom] = valeur;
    if (['checked', 'disabled', 'hidden', 'open'].includes(nom)) this[nom] = true;
    if (nom.startsWith('data-')) this.dataset[nom.slice(5).replace(/-([a-z])/g, (_, c) => c.toUpperCase())] = valeur;
  }
  getAttribute(nom) { return this.attributs[nom] ?? null; }
  append(...enfants) {
    this.enfants.push(...enfants);
    for (const e of enfants) if (e instanceof Element) e.parentElement = this;
  }
  remove() { this.parentElement.enfants = this.parentElement.enfants.filter((e) => e !== this); }
  replaceChildren(...enfants) { this.enfants = []; this.append(...enfants); }
  focus() { document.activeElement = this; this.dispatchEvent(new Event('focus')); }
  contains(element) { return this === element || this.descendants().includes(element); }
  getClientRects() { return []; }
  descendants() { return this.enfants.filter((e) => e instanceof Element).flatMap((e) => [e, ...e.descendants()]); }
  querySelectorAll(selecteur) {
    const [premier, suite] = selecteur.split(' ');
    const [_, balise, classe, attribut, valeur, pseudo, exclue] = /^([a-z0-9]+)?(?:\.([\w-]+))?(?:\[([\w-]+)(?:="([^"]*)")?\])?(?::(focus|checked))?(?::not\(\.([\w-]+)\))?$/.exec(premier);
    const trouves = this.descendants().filter((e) =>
      (!balise || e.balise === balise) && (!classe || e.classe.has(classe))
      && (!exclue || !e.classe.has(exclue))
      && (!attribut || (valeur === undefined ? e.getAttribute(attribut) !== null : e.getAttribute(attribut) === valeur))
      && (!pseudo || (pseudo === 'focus' ? document.activeElement === e : e.checked)));
    return suite ? trouves.flatMap((e) => e.querySelectorAll(suite)) : trouves;
  }
  querySelector(selecteur) { return this.querySelectorAll(selecteur)[0] ?? null; }
  click() { if (!this.disabled) this.dispatchEvent(new Event('click')); }
  close() {
    this.open = false;
    delete this.attributs.open;
    this.dispatchEvent(new Event('close'));
  }
}

const porte = 'data:text/javascript,' + encodeURIComponent(`
  export * from '/app/dom.js';
  export { actionsModule } from '/app/extensions-modules.js';
  export { imageSiDisponible } from '/app/images.js';
  export { api, lireCsrf } from '/app/connexion.js';
  export const chargerFeuille = async () => {};
  export const restaurerFenetre = () => false;
  export const equiperFenetre = (fenetre) => fenetre.setAttribute('open', '');
  export function equiperBarreApp(barre, { debut, titre, fin = [] }) {
    barre.append(...debut, titre, ...fin.filter(Boolean));
    return barre;
  }
`);
const web = new URL('../../../web/public/', import.meta.url);
const liens = registerHooks({ resolve(nom, contexte, suivant) {
  if (nom === '/app/socle.js') return suivant(porte, contexte);
  return suivant(nom.startsWith('/app/') ? new URL(nom.slice(5), web).href : nom, contexte);
} });
const { ouvrirActualites } = await import('../portail/actualites.js');
liens.deregister();

function installer(t, csrf) {
  const body = new Element('body');
  const evenements = new EventTarget();
  globalThis.document = { body, createElement: (b) => new Element(b), createElementNS: (_, b) => new Element(b),
    querySelector: body.querySelector.bind(body), querySelectorAll: body.querySelectorAll.bind(body) };
  globalThis.addEventListener = evenements.addEventListener.bind(evenements);
  globalThis.removeEventListener = evenements.removeEventListener.bind(evenements);
  setCsrf(csrf);
  t.after(() => {
    setCsrf(null);
    delete globalThis.document;
    delete globalThis.addEventListener;
    delete globalThis.removeEventListener;
  });
  return body;
}

const articles = ['a', 'b', 'c'].map((lettre, i) => ({
  id: lettre.repeat(32), titre: 'Article fictif ' + (i + 1), source: 'Journal fictif', sourceId: 1,
  lu: false, date: Date.UTC(2026, 11, 10),
}));

const donnees = (liste = articles) => ({ articles: liste, sources: [], categories: [], configure: true, nonLus: 3 });
const bouton = (body, texte) => body.querySelectorAll('button').find((b) => b.textContent === texte);
const echap = () => Object.assign(new Event('keydown', { cancelable: true }), { key: 'Escape' });

function selectionnerTout(body) {
  bouton(body, 'Sélectionner').click();
  bouton(body, 'Tout sélectionner').click();
}

function simulerMarquages(t, lu = false) {
  const [article] = articles;
  const ecritures = [], lectures = [];
  const etat = () => ({ ...article, lu });
  t.mock.method(globalThis, 'fetch', async (adresse, options) => {
    if (options.method === 'POST') {
      const { ids = [article.id], lu: valeur } = JSON.parse(options.body);
      const reponse = Promise.withResolvers();
      ecritures.push({ ids, lu: valeur, appliquer() {
        lu = valeur;
        reponse.resolve(Response.json(ids.length === 1 && adresse.includes('/article/') ? etat() : { nonLus: lu ? 0 : 1 }));
      } });
      return reponse.promise;
    }
    if (adresse.endsWith('/vues')) return Response.json({ vues: [] });
    if (adresse.endsWith('/article/' + article.id)) return Response.json(etat());
    const filtre = new URL(adresse, 'https://portail.example').searchParams.get('filtre');
    lectures.push(filtre);
    return Response.json({ ...donnees(filtre === 'non-lus' && lu ? [] : [etat()]), nonLus: lu ? 0 : 1 });
  });
  return { ecritures, lectures, etat };
}

test('Actualités groupe les cases cochées et rend le focus après Échap et après le marquage', async (t) => {
  const body = installer(t, 'jeton-fictif');
  const appels = [];
  let valider;
  t.mock.method(globalThis, 'fetch', async (adresse, options) => {
    if (options.method === 'POST') {
      appels.push([adresse, options.headers['X-CSRF'], JSON.parse(options.body)]);
      return new Promise((resolve) => { valider = resolve; });
    }
    if (adresse.endsWith('/vues')) return Response.json({ vues: [] });
    assert.match(adresse, /^\/admin\/api\/prive\/actualites\/articles\?/);
    return Response.json({ articles, sources: [], categories: [], configure: true, nonLus: 3 });
  });
  await ouvrirActualites({ autorise: () => true });
  await setImmediate();
  const fenetre = body.querySelector('dialog');
  const bouton = (texte) => body.querySelectorAll('button').find((b) => b.textContent === texte);
  const cases = () => body.querySelectorAll('input[type="checkbox"]');
  const mode = bouton('Sélectionner');
  assert.ok(mode && !mode.hidden);

  mode.click();
  const [a] = cases();
  assert.equal(document.activeElement, a);
  assert.match(a.getAttribute('aria-label'), /Article fictif 1/);
  bouton('Tout sélectionner').click();
  assert.ok(cases().every((caseArticle) => caseArticle.checked));
  bouton('Tout désélectionner').click();
  assert.ok(cases().every((caseArticle) => !caseArticle.checked));
  const echap = Object.assign(new Event('keydown', { cancelable: true }), { key: 'Escape' });
  fenetre.dispatchEvent(echap);
  assert.equal(echap.defaultPrevented, true);
  assert.equal(document.activeElement, mode);
  assert.equal(cases().length, 0);
  assert.deepEqual(appels, []);

  const carte = body.querySelector('[data-article]');
  for (const [type, instant] of [['pointerdown', 0], ['pointerup', 600]]) {
    const e = Object.assign(new Event(type), { pointerType: 'touch', isPrimary: true, pointerId: 1, clientX: 0, clientY: 0 });
    Object.defineProperty(e, 'timeStamp', { value: instant });
    carte.dispatchEvent(e);
  }
  assert.equal(cases()[0].checked, true);
  assert.equal(mode.textContent, 'Terminé');
  assert.equal(document.activeElement, cases()[0]);
  cases()[1].checked = true;
  cases()[1].dispatchEvent(new Event('change'));
  assert.equal(cases()[2].checked ?? false, false);
  assert.ok(body.querySelectorAll('[role="status"]').some((e) => e.textContent === '2 articles sélectionnés'));
  const lire = bouton('Marquer comme lu');
  lire.focus();
  lire.click();
  lire.click();
  assert.deepEqual(appels, [['/admin/api/prive/actualites/articles', 'jeton-fictif', { ids: [articles[0].id, articles[1].id], lu: true }]]);
  valider(Response.json({}, { status: 503 }));
  await setImmediate();
  assert.ok(cases()[0].checked && cases()[1].checked);
  assert.equal(document.activeElement, lire);

  const nonLu = bouton('Marquer comme non lu');
  nonLu.click();
  assert.deepEqual(appels[1][2], { ids: [articles[0].id, articles[1].id], lu: false });
  valider(Response.json({ nonLus: 3 }));
  await setImmediate();
  assert.equal(cases().length, 0);
  assert.equal(document.activeElement, mode);
  assert.equal(mode.textContent, 'Sélectionner');
});

test('une transition interrompue par la sélection ne marque pas l’article comme lu', async (t) => {
  const body = installer(t, 'jeton-fictif');
  document.documentElement = new Element('html');
  globalThis.matchMedia = () => ({ matches: false });
  t.after(() => { delete globalThis.matchMedia; });
  let presenter;
  document.startViewTransition = (miseAJour) => {
    presenter = miseAJour;
    const fin = Promise.withResolvers();
    return { ready: Promise.resolve(), finished: fin.promise, skipTransition: fin.resolve };
  };
  const ecritures = [];
  t.mock.method(globalThis, 'fetch', async (adresse, options) => {
    if (options.method === 'POST') ecritures.push(adresse);
    if (adresse.endsWith('/vues')) return Response.json({ vues: [] });
    if (adresse.includes('/article/')) return Response.json(articles[0]);
    return Response.json(donnees());
  });
  await ouvrirActualites({ autorise: () => true });
  await setImmediate();
  const carte = body.querySelector('[data-article]');
  carte.querySelector('strong').getClientRects = () => [{}];
  carte.click();
  await setImmediate();
  assert.equal(typeof presenter, 'function');
  bouton(body, 'Sélectionner').click();
  presenter();
  assert.equal(body.querySelector('.actualites-lecteur').hidden, true);
  assert.deepEqual(ecritures, []);
});

test('le lot non lu attend que le marquage automatique déjà parti soit traité', async (t) => {
  const body = installer(t, 'jeton-fictif');
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const auto = Promise.withResolvers();
  let lu = false;
  const ecritures = [];
  t.mock.method(globalThis, 'fetch', async (adresse, options) => {
    if (options.method === 'POST') {
      const { lu: valeur } = JSON.parse(options.body);
      ecritures.push(valeur);
      if (adresse.includes('/article/')) await auto.promise;
      lu = valeur;
      return Response.json({ nonLus: lu ? 0 : 1 });
    }
    if (adresse.endsWith('/vues')) return Response.json({ vues: [] });
    if (adresse.includes('/article/')) return Response.json({ ...articles[0], lu });
    return Response.json(donnees([{ ...articles[0], lu }]));
  });
  await ouvrirActualites({ autorise: () => true });
  await setImmediate();
  body.querySelector('[data-article]').click();
  await setImmediate();
  assert.equal(body.querySelector('.actualites-lecteur').hidden, false);
  assert.deepEqual(ecritures, [true]);
  body.querySelectorAll('article button').find((b) => b.getAttribute('aria-label') === 'Retour aux articles').click();
  t.mock.timers.tick(1500);
  await setImmediate();
  selectionnerTout(body);
  bouton(body, 'Marquer comme non lu').click();
  await setImmediate();
  assert.deepEqual(ecritures, [true]);
  auto.resolve();
  await setImmediate();
  assert.deepEqual(ecritures, [true, false]);
  assert.equal(lu, false);
});

for (const commande of ['Terminé', 'Échap']) {
  test(`la sélection se ferme avec ${commande} pendant l’envoi et la liste se recharge ensuite`, async (t) => {
    const body = installer(t, 'jeton-fictif');
    const lot = Promise.withResolvers();
    let lectures = 0;
    t.mock.method(globalThis, 'fetch', async (adresse, options) => {
      if (options.method === 'POST') return lot.promise;
      if (adresse.endsWith('/vues')) return Response.json({ vues: [] });
      lectures++;
      return Response.json(donnees());
    });
    await ouvrirActualites({ autorise: () => true });
    await setImmediate();
    selectionnerTout(body);
    bouton(body, 'Marquer comme lu').click();
    const mode = bouton(body, 'Terminé');
    if (commande === 'Terminé') mode.click();
    else {
      const evenement = echap();
      body.querySelector('dialog').dispatchEvent(evenement);
      assert.equal(evenement.defaultPrevented, true);
    }
    assert.equal(mode.textContent, 'Sélectionner');
    assert.equal(document.activeElement, mode);
    assert.equal(body.querySelectorAll('input[type="checkbox"]').length, 0);
    assert.equal(lectures, 1);
    lot.resolve(Response.json({ nonLus: 0 }));
    await setImmediate();
    assert.equal(lectures, 2);
  });
}

test('la recherche différée est appliquée après un échec du marquage groupé', async (t) => {
  const body = installer(t, 'jeton-fictif');
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const lot = Promise.withResolvers();
  t.mock.method(globalThis, 'fetch', async (adresse, options) => {
    if (options.method === 'POST') return lot.promise;
    if (adresse.endsWith('/vues')) return Response.json({ vues: [] });
    const filtre = new URL(adresse, 'https://portail.example').searchParams.get('recherche');
    return Response.json(donnees(filtre === 'fictif 2' ? [articles[1]] : articles));
  });
  await ouvrirActualites({ autorise: () => true });
  await setImmediate();
  selectionnerTout(body);
  bouton(body, 'Marquer comme lu').click();
  const champ = body.querySelector('input[type="search"]');
  champ.value = 'fictif 2';
  champ.dispatchEvent(new Event('input'));
  t.mock.timers.tick(250);
  lot.resolve(Response.json({}, { status: 503 }));
  await setImmediate();
  assert.deepEqual(body.querySelectorAll('[data-article]').map((carte) => carte.dataset.article), [articles[1].id]);
});

test('le lot non lu attend le marquage automatique de la fenêtre fermée', async (t) => {
  const body = installer(t, 'session-fictive-reouverture');
  const auto = Promise.withResolvers();
  const [article] = articles;
  const ecritures = [];
  let lu = false;
  t.mock.method(globalThis, 'fetch', async (adresse, options) => {
    if (options.method === 'POST') {
      const { ids, lu: valeur } = JSON.parse(options.body);
      ecritures.push([ids ?? [article.id], valeur]);
      if (adresse.endsWith('/article/' + article.id)) await auto.promise;
      lu = valeur;
      return Response.json({ nonLus: lu ? 0 : 1 });
    }
    if (adresse.endsWith('/vues')) return Response.json({ vues: [] });
    if (adresse.endsWith('/article/' + article.id)) return Response.json({ ...article, lu });
    return Response.json(donnees([{ ...article, lu }]));
  });
  const autorise = () => true;
  await ouvrirActualites({ autorise });
  await setImmediate();
  body.querySelector('[data-article]').click();
  await setImmediate();
  assert.deepEqual(ecritures, [[[article.id], true]]);
  body.querySelector('dialog').close();
  await ouvrirActualites({ autorise });
  await setImmediate();
  selectionnerTout(body);
  bouton(body, 'Marquer comme non lu').click();
  await setImmediate();
  assert.deepEqual(ecritures, [[[article.id], true]]);
  auto.resolve();
  await setImmediate();
  assert.deepEqual(ecritures, [[[article.id], true], [[article.id], false]]);
  assert.equal(lu, false);
});

test('un marquage automatique suspendu laisse passer un autre article et borne l’attente du même article', async (t) => {
  const body = installer(t, 'session-fictive-attente');
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const auto = Promise.withResolvers();
  const [a, b] = articles;
  const lots = [];
  t.mock.method(globalThis, 'fetch', async (adresse, options) => {
    if (options.method === 'POST') {
      if (adresse.endsWith('/article/' + a.id)) return auto.promise;
      lots.push(JSON.parse(options.body));
      return Response.json({ nonLus: 2 });
    }
    if (adresse.endsWith('/vues')) return Response.json({ vues: [] });
    if (adresse.endsWith('/article/' + a.id)) return Response.json(a);
    return Response.json(donnees());
  });
  await ouvrirActualites({ autorise: () => true });
  await setImmediate();
  body.querySelector('[data-article]').click();
  await setImmediate();
  body.querySelectorAll('article button').find((b) => b.getAttribute('aria-label') === 'Retour aux articles').click();
  t.mock.timers.tick(1500);
  await setImmediate();

  function marquer(article, lu) {
    bouton(body, 'Sélectionner').click();
    const caseArticle = body.querySelectorAll('[data-selection-article]').find((c) => c.value === article.id);
    caseArticle.checked = true;
    caseArticle.dispatchEvent(new Event('change'));
    bouton(body, lu ? 'Marquer comme lu' : 'Marquer comme non lu').click();
  }

  marquer(b, true);
  await setImmediate();
  assert.deepEqual(lots, [{ ids: [b.id], lu: true }]);
  marquer(a, false);
  assert.equal(body.querySelector('.actualites-liste').inert, true);
  t.mock.timers.tick(1500);
  await setImmediate();
  assert.equal(body.querySelector('.actualites-liste').inert, false);
  assert.match(body.querySelector('.actualites-selection-pied').querySelector('[role="alert"]').textContent, /marquage automatique.*en cours/i);
  assert.deepEqual(lots, [{ ids: [b.id], lu: true }]);
  bouton(body, 'Terminé').click();
  assert.ok(bouton(body, 'Sélectionner'));

  auto.resolve(Response.json({ nonLus: 1 }));
  await setImmediate();
  assert.deepEqual(lots, [{ ids: [b.id], lu: true }]);
});

test('un échec du lot reste visible dans la liste pendant et après son rechargement', async (t) => {
  const body = installer(t, 'session-fictive-erreur');
  t.mock.timers.enable({ apis: ['setTimeout'] });
  for (const sortie of ['Terminé', 'recherche']) {
    const lot = Promise.withResolvers();
    const rechargement = Promise.withResolvers();
    let lectures = 0;
    const requetes = t.mock.method(globalThis, 'fetch', async (adresse, options) => {
      if (options.method === 'POST') return lot.promise;
      if (adresse.endsWith('/vues')) return Response.json({ vues: [] });
      return ++lectures === 1 ? Response.json(donnees()) : rechargement.promise;
    });
    await ouvrirActualites({ autorise: () => true });
    await setImmediate();
    selectionnerTout(body);
    bouton(body, 'Marquer comme lu').click();
    if (sortie === 'Terminé') bouton(body, sortie).click();
    else {
      const champ = body.querySelector('input[type="search"]');
      champ.value = 'fictif 2';
      champ.dispatchEvent(new Event('input'));
      t.mock.timers.tick(250);
    }
    lot.resolve(Response.json({}, { status: 503 }));
    await setImmediate();
    assert.equal(lectures, 2, sortie);
    const statut = body.querySelector('.actualites-contenu').querySelector('[role="status"]');
    assert.match(statut.textContent, /Modification impossible/i, sortie);
    rechargement.resolve(Response.json(donnees()));
    await setImmediate();
    assert.equal(body.querySelectorAll('[data-article]').length, 3, sortie);
    assert.match(statut.textContent, /Modification impossible/i, sortie);
    body.querySelector('dialog').close();
    requetes.mock.restore();
  }
});

test('la sélection reste absente pour un visiteur et en essai local', async (t) => {
  const body = installer(t, 'essai');
  t.mock.method(globalThis, 'fetch', async () => Response.json({
    articles, sources: [], categories: [], configure: true, nonLus: 3,
  }));
  for (const prive of [false, true]) {
    await ouvrirActualites({ prive, autorise: () => true });
    await setImmediate();
    assert.equal(body.querySelectorAll('button').some((b) => b.textContent === 'Sélectionner'), false);
    assert.equal(body.querySelectorAll('input[type="checkbox"]').length, 0);
    body.replaceChildren();
  }
});

test('après réouverture, une commande individuelle attend le lot déjà envoyé pour le même article', async (t) => {
  const body = installer(t, 'session-fictive-lot-ferme');
  const { ecritures, etat } = simulerMarquages(t, true);
  const autorise = () => true;
  await ouvrirActualites({ autorise });
  await setImmediate();
  selectionnerTout(body);
  bouton(body, 'Marquer comme lu').click();
  assert.equal(ecritures.length, 1);
  body.querySelector('dialog').close();

  await ouvrirActualites({ autorise });
  await setImmediate();
  body.querySelector('[data-actions-article]').click();
  bouton(body, 'Marquer comme non lu').click();
  await setImmediate();
  assert.deepEqual(ecritures.map((e) => e.lu), [true]);

  ecritures[0].appliquer();
  await setImmediate();
  assert.deepEqual(ecritures.map((e) => e.lu), [true, false]);
  assert.deepEqual(ecritures[0].ids, ecritures[1].ids);
  ecritures[1].appliquer();
  await setImmediate();
  assert.equal(etat().lu, false);
  assert.equal(body.querySelector('[data-article]').getAttribute('data-lu'), 'false');
});

test('la rubrique Non lus attend le marquage automatique en quittant le lecteur', async (t) => {
  const body = installer(t, 'session-fictive-rubrique');
  const { ecritures, lectures } = simulerMarquages(t);
  await ouvrirActualites({ autorise: () => true });
  await setImmediate();
  body.querySelector('[data-article]').click();
  await setImmediate();
  assert.equal(body.querySelector('.actualites-lecteur').hidden, false);
  assert.deepEqual(ecritures.map((e) => e.lu), [true]);

  body.querySelector('[data-choix="non-lus"]').click();
  await setImmediate();
  assert.deepEqual(lectures, ['tous']);
  ecritures[0].appliquer();
  await setImmediate();
  assert.deepEqual(lectures, ['tous', 'non-lus']);
  assert.equal(body.querySelector('[data-article]'), null);
});

test('Terminé rend la liste interactive après le délai et conserve l’ordre du lot sans réponse', async (t) => {
  const body = installer(t, 'session-fictive-lot-suspendu');
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const { ecritures, etat } = simulerMarquages(t);
  await ouvrirActualites({ autorise: () => true });
  await setImmediate();
  selectionnerTout(body);
  bouton(body, 'Marquer comme lu').click();
  bouton(body, 'Terminé').click();
  const liste = body.querySelector('.actualites-liste');
  assert.equal(liste.inert, true);
  assert.equal(ecritures.length, 1);

  t.mock.timers.tick(1500);
  await setImmediate();
  assert.equal(liste.inert, false);
  const statut = body.querySelector('.actualites-contenu').querySelector('[role="status"]');
  assert.match(statut.textContent, /résultat.*indéterminé/i);

  selectionnerTout(body);
  bouton(body, 'Marquer comme non lu').click();
  await setImmediate();
  assert.deepEqual(ecritures.map((e) => e.lu), [true]);
  ecritures[0].appliquer();
  await setImmediate();
  assert.deepEqual(ecritures.map((e) => e.lu), [true, false]);
  ecritures[1].appliquer();
  await setImmediate();
  assert.equal(etat().lu, false);
  assert.equal(liste.inert, false);
});

test('Actualités réunit les actions et mémorise les rubriques sans enregistrer les contenus', async (t) => {
  const body = installer(t, 'jeton-fictif');
  const memoire = new Map();
  globalThis.localStorage = { getItem: k => memoire.get(k), setItem: (k, v) => memoire.set(k, v) };
  t.after(() => { delete globalThis.localStorage; });
  t.mock.method(globalThis, 'fetch', async adresse => Response.json(adresse.endsWith('/vues') ? { vues: [] }
    : { articles, sources: [{ id: 'a', titre: 'Journal fictif' }], categories: ['Culture'], configure: true, nonLusSelection: 2 }));
  await ouvrirActualites({ autorise: () => true });
  await setImmediate();
  const menu = body.querySelector('.actualites-options');
  assert.ok(menu?.hidden);
  body.querySelector('.actualites-plus').click();
  assert.equal(menu.hidden, false);
  for (const nom of ['Cartes', 'Liste', 'Tout marquer comme lu', 'Enregistrer cette vue', 'Sélectionner']) assert.ok(menu.textContent.includes(nom), nom);
  assert.equal(body.querySelectorAll('.actualites-une').length, 2);
  assert.equal(body.querySelector('h3').textContent, 'À la une');
  assert.ok(body.querySelector('.actualites-titre-page').textContent.includes('Aujourd’hui'));
  const nav = body.querySelector('nav');
  const focus = Promise.withResolvers();
  nav.querySelector('input').addEventListener('focus', focus.resolve, { once: true });
  bouton(nav, 'Rechercher').click();
  await focus.promise;
  assert.equal(document.activeElement, nav.querySelector('input'));
  const groupes = () => nav.querySelectorAll('summary').map(s => s.textContent);
  assert.deepEqual(groupes(), ['Bibliothèque', 'Sujets', 'Chaînes']);
  bouton(nav, 'Modifier').click();
  nav.querySelectorAll('button').find(b => b.getAttribute('aria-label') === 'Monter Sujets').click();
  nav.querySelectorAll('button').find(b => b.getAttribute('aria-label') === 'Masquer Chaînes').click();
  bouton(nav, 'Terminé').click();
  assert.deepEqual(groupes(), ['Sujets', 'Bibliothèque']);
  assert.ok([...memoire.values()].some(v => v.includes('Chaînes') && !v.includes('Journal fictif')));
});

test('Mis à jour exige une lecture suivie d’une modification de la carte', async t => {
  const body = installer(t, 'jeton-fictif');
  const article = { ...articles[0], id: 'd'.repeat(32), lu: true, extrait: 'Version initiale' };
  t.mock.method(globalThis, 'fetch', async adresse => Response.json(adresse.endsWith('/vues') ? { vues: [] }
    : adresse.includes('/article/') ? { ...article, texte: article.extrait } : donnees([article])));
  await ouvrirActualites({ autorise: () => true });
  await setImmediate();
  assert.equal(body.querySelectorAll('.actualites-maj').length, 0);
  for (const attendu of [1, 0]) {
    body.querySelector('[data-article]').click();
    await setImmediate();
    article.extrait = 'Version révisée';
    body.querySelectorAll('button').find(b => b.getAttribute('aria-label') === 'Retour aux articles').click();
    await setImmediate();
    assert.equal(body.querySelectorAll('.actualites-maj').length, attendu);
  }
});
