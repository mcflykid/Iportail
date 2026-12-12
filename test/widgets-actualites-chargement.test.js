import assert from 'node:assert/strict';
import { setImmediate } from 'node:timers/promises';
import test from 'node:test';
import './porte-socle-node.mjs';
import { viderSourcesPrivees } from '../web/public/rafraichissement.js';

// Widget rangé dans son app (modules/actualites/portail/widgets/) : il reçoit son cadre du socle et le remplit.
const { monter } = await import('/app/modules/actualites/widgets/actualites.js');

function element(localName) {
  return {
    localName, children: [], attributs: {}, isConnected: true,
    classList: {
      valeurs: new Set(),
      add(...classes) { for (const nom of classes) this.valeurs.add(nom); },
      remove(nom) { this.valeurs.delete(nom); },
      toggle(nom, actif) { if (actif) this.add(nom); else this.remove(nom); },
      contains(nom) { return this.valeurs.has(nom); },
    },
    append(...enfants) { this.children.push(...enfants); },
    replaceChildren(...enfants) { this.children = enfants; },
    setAttribute(nom, valeur) { this.attributs[nom] = valeur; },
    removeAttribute(nom) { delete this.attributs[nom]; },
    closest: () => true,
    matches: selecteur => selecteur === '.avec-age-collecte',
    querySelector: () => null,
    getBoundingClientRect: () => ({ bottom: 0 }),
    addEventListener() {},
  };
}

test('Actualités réserve ses lignes jusqu’au premier résultat exploitable', async t => {
  const precedent = globalThis.document;
  globalThis.document = {
    createElement: element, createElementNS: (_, nom) => element(nom),
    body: { classList: { contains: classe => classe === 'session-ouverte' } },
  };
  const publique = Promise.withResolvers();
  t.after(async () => {
    publique.resolve(Response.json({ elements: [] }));
    await setImmediate();
    globalThis.document = precedent;
  });
  let statutPrive = { status: 503, headers: { 'X-Source-Preparation': '1' } };
  t.mock.method(globalThis, 'fetch', chemin => chemin.startsWith('/admin/')
    ? Promise.resolve(new Response(null, statutPrive)) : publique.promise);

  const actualites = (w, pagePrivee = false) => {
    const cadre = element('article');
    monter(cadre, { label: 'Actualités' }, { w, h: 2, pagePrivee, rafraichir: false });
    return cadre;
  };
  const [, listePetite, etatPetit] = actualites(2).children;
  const [, listeMoyenne, etatMoyen] = actualites(4, true).children;
  for (const [liste, nombre] of [[listePetite, 1], [listeMoyenne, 3]]) {
    assert.equal(liste.attributs['aria-busy'], 'true');
    assert.deepEqual(liste.children.map(ligne => [ligne.className, ligne.attributs['aria-hidden']]),
      Array.from({ length: nombre }, () => ['actu-attente', 'true']));
  }

  publique.resolve(Response.json({ elements: [{ titre: 'Article fictif' }] }));
  await setImmediate();
  assert.equal(listePetite.attributs['aria-busy'], undefined);
  assert.equal(listePetite.children[0].children[0].children[1].textContent, 'Article fictif');
  assert.equal(etatPetit.hidden, true);
  assert.equal(listeMoyenne.attributs['aria-busy'], 'true');
  assert.equal(etatMoyen.textContent, 'Chargement…');

  viderSourcesPrivees();
  statutPrive = { status: 503 };
  const [, listeEnPanne, etatEnPanne] = actualites(4, true).children;
  await setImmediate();
  assert.equal(listeEnPanne.attributs['aria-busy'], undefined);
  assert.deepEqual(listeEnPanne.children, []);
  assert.equal(etatEnPanne.textContent, 'Actualités indisponibles');
});

test('Sujet charge seulement le choix connu et conserve un état vide si la chaîne a disparu', async t => {
  const precedent = globalThis.document;
  globalThis.document = {
    createElement: element, createElementNS: (_, nom) => element(nom),
    body: { classList: { contains: classe => classe === 'session-ouverte' } },
  };
  t.after(() => { globalThis.document = precedent; viderSourcesPrivees(); });
  const demandes = [];
  t.mock.method(globalThis, 'fetch', async chemin => {
    demandes.push(chemin);
    return Response.json({ categories: ['Art & nature'], sources: [{ id: 2, titre: 'Journal' }],
      articles: [{ titre: 'Les jardins', source: 'Journal', lu: false }] });
  });
  const chemin = '/admin/api/prive/actualites/articles';
  for (const [sujet, filtre] of [[undefined, '?categorie=Art+%26+nature'], ['source:2', '?source=2'], ['source:3', '']]) {
    viderSourcesPrivees();
    demandes.length = 0;
    const cadre = element('article');
    monter(cadre, { config: { variante: 'sujet', sujet } }, { w: 4, h: 4, pagePrivee: true, rafraichir: false });
    await setImmediate();
    assert.deepEqual(demandes, filtre ? [chemin, chemin + filtre] : [chemin]);
    const liste = cadre.children[1];
    if (filtre) {
      assert.ok(liste.classList.contains('actu-rubriques'));
      assert.equal(liste.children[0].children[0].textContent, 'À la une');
    } else assert.equal(liste.children[0].textContent, 'Aucun article');
  }
});
