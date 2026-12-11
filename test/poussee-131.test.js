import assert from 'node:assert/strict';
import test from 'node:test';
import { COLONNES_ACCUEIL, LIGNES_ACCUEIL } from '../web/public/accueil-modele.js';
import { calculerPoussee } from '../web/admin/poussee.js';

const it = (id, col, lig = 0, w = 1, h = 1, type = w === 1 ? 'app' : 'widget') => ({ id, col, lig, w, h, type });
const page = (elements, prive = false) => ({ elements, prive });
const grille = { cols: 4, lignes: 3 };
const pousser = (pages, element, origine, destination, col, lig, options) =>
  calculerPoussee(pages, element, { origine, destination, col, lig, ...grille, ...options });
const positions = (resultat, p = 0) =>
  Object.fromEntries(resultat[p].map(({ element, col, lig }) => [element.id, [col, lig]]));

test('les icônes se décalent en flux, dans leur ordre d’origine', () => {
  const a = it('a', 3, 1);
  const pages = [page([it('c', 3), a, it('b', 2), it('d', 0, 1)])];
  const avant = structuredClone(pages);
  assert.deepEqual(positions(pousser(pages, a, 0, 0, 2, 0)), { a: [2, 0], b: [3, 0], c: [0, 1], d: [1, 1] });
  assert.deepEqual(pages, avant);
});

test('une pile et les icônes gardent leur taille et évitent le rectangle inséré', () => {
  const w = it('w', 0, 0, 2, 2);
  const pile = it('p', 0, 0, 2, 2, 'pile');
  const pages = [page([pile, it('a', 2), it('b', 2, 1)])];
  const r = pousser(pages, w, null, 0, 0, 0);
  assert.deepEqual(positions(r), { w: [0, 0], p: [2, 0], a: [0, 2], b: [1, 2] });
  assert.equal(r[0].find(({ element }) => element === pile).element.h, 2);
  const apres = r.map((places) => page(places.map(({ element, col, lig }) => ({ ...element, col, lig }))));
  assert.deepEqual(positions(pousser(apres, apres[0].elements[0], 0, 0, 0, 0)), positions(r));
});

test('un widget sur des icônes, un dossier ou un bord', () => {
  const w = it('w', 0, 0, 2, 2);
  const pages = [page([it('d', 1, 0, 1, 1, 'dossier'), it('b', 0, 1)])];
  assert.deepEqual(positions(pousser(pages, w, null, 0, 0, 0)), { w: [0, 0], d: [2, 0], b: [2, 1] });
  assert.equal(pousser(pages, w, null, 0, 3, 0), null);
  assert.equal(pousser(pages, w, null, 0, 0, -1), null);
});

test('une page pleine se réorganise en utilisant la case libérée, ou refuse un ajout', () => {
  const icones = Array.from({ length: 12 }, (_, i) => it(String(i), i % 4, Math.floor(i / 4)));
  const pages = [page(icones)];
  const r = pousser(pages, icones[0], 0, 0, 3, 2);
  assert.deepEqual(positions(r)['1'], [0, 0]);
  assert.deepEqual(positions(r)['0'], [3, 2]);
  assert.equal(pousser(pages, it('nouveau', 0), null, 0, 3, 2), null);
});

test('débordement vers la prochaine page de même visibilité, sans doublon ni fuite vers le public', () => {
  const pile = it('pile', 0, 0, 4, 3, 'pile');
  const widget = it('widget', 0, 0, 4, 3);
  const pages = [page([pile], true), page([]), page([], true)];
  const options = { estPrive: (e) => e === pile };
  const r = pousser(pages, widget, null, 0, 0, 0, options);
  assert.deepEqual(r.map((p) => p.map(({ element }) => element.id)), [['widget'], [], ['pile']]);
  assert.equal(pousser(pages, pile, 0, 1, 0, 0, options), null);
  assert.equal(pousser(pages, pile, null, 2, 0, 0, options), null);
});

test('un ajout issu du dock utilise la grille sans modifier la liste du dock', () => {
  const dock = ['a', 'reglages'];
  const pages = [page([it('b', 0)])];
  assert.deepEqual(positions(pousser(pages, it(dock[0], 0), null, 0, 0, 0)), { a: [0, 0], b: [1, 0] });
  assert.deepEqual(dock, ['a', 'reglages']);
});

test('la disposition poussée passe la validation de la grille et des formats du serveur', async () => {
  const { readFile } = await import('node:fs/promises');
  const { valider } = await import('../server/disposition.js');
  const modele = JSON.parse(await readFile(new URL('./exemples/catalogue.json', import.meta.url)));
  const [a, b, c] = Object.keys(modele.apps).filter((id) => modele.apps[id].href.startsWith('https://'));
  modele.dock = ['reglages'];
  modele.profils = [];
  modele.widgets['horloge-test'] = { type: 'horloge', label: 'Horloge', config: {} };
  const w = it('horloge-test', 0, 2, 2, 2);
  modele.pages = [page([it(a, 0), it(b, 1), it(c, 2), w])];
  const plan = pousser(modele.pages, w, 0, 0, 0, 0, { cols: 12, lignes: 8 });
  modele.pages[0].elements = plan[0].map(({ element, col, lig }) => ({ ...element, col, lig }));
  const valide = valider(modele);
  assert.equal(valide.ok, true, JSON.stringify(valide.erreurs));
  assert.equal(valide.disposition.pages[0].elements.length, 4);
});

test('une poussée qui échoue sur la page suivante laisse toutes les pages intactes', () => {
  const plein = it('premier', 0, 0, 4, 3);
  const pages = [page([plein]), page([it('second', 0, 0, 4, 3)])];
  const avant = structuredClone(pages);
  assert.equal(pousser(pages, it('entrant', 0, 0, 4, 3), null, 0, 0, 0), null);
  assert.deepEqual(pages, avant);
});

test('la poussée atteint les bords de la grille 14 × 8 et refuse tout dépassement sans déplacer les voisins', () => {
  const lig = LIGNES_ACCUEIL - 1;
  const source = it('source', 12, lig);
  const pages = [page([source, it('voisin', 13, lig)])];
  const avant = structuredClone(pages);
  const options = { cols: COLONNES_ACCUEIL, lignes: LIGNES_ACCUEIL };
  assert.deepEqual(positions(pousser(pages, source, 0, 0, 13, lig, options)), { voisin: [12, lig], source: [13, lig] });
  assert.equal(pousser(pages, source, 0, 0, 14, lig, options), null);
  assert.equal(pousser(pages, source, 0, 0, 13, LIGNES_ACCUEIL, options), null);
  assert.deepEqual(pages, avant);
});
