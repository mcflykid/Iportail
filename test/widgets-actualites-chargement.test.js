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
    classList: { add() {}, remove() {} },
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
