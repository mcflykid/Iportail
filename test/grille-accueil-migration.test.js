import assert from 'node:assert/strict';
import test from 'node:test';
import { GRILLE, projectionPublique, valider } from '../server/disposition.js';
import { LIGNES_ACCUEIL } from '../web/public/accueil-modele.js';

const element = (id, col, lig, w = 1, h = 1, type = 'widget') => ({ type, id, col, lig, w, h });
const rectangle = (colonnes, lignes) => Array.from({ length: colonnes * lignes }, (_, i) =>
  element('case-' + i, i % colonnes, Math.floor(i / colonnes)));
const page = (id, elements, prive = false) => ({ id, elements, ...(prive ? { prive } : {}) });

function document(pages) {
  const widgets = Object.fromEntries(pages.flatMap(p => p.elements)
    .filter(it => it.type === 'widget').map(({ id }) => [id, { type: 'lecture', label: 'Lecture fictive', config: {} }]));
  return { version: 3, rev: 4, reglages: { grilleMoyenne: true }, apps: {}, widgets, dock: [], pages };
}

function normaliser(brut) {
  const resultat = valider(brut, { lectureHistorique: true });
  assert.equal(resultat.ok, true, resultat.erreurs?.join(' '));
  return resultat;
}

test('la migration garde les 72 placements, leur ordre et une septième rangée déjà valide', () => {
  const pages = [page('accueil', rectangle(12, 6).reverse()), page('suivante', [element('bas', 11, 6)])];
  const brut = document(pages);
  const { disposition } = normaliser(brut);
  assert.equal(disposition.reglages.grilleAccueil, '14x8');
  assert.deepEqual(disposition.pages, pages);
  assert.deepEqual(normaliser(disposition).disposition, disposition);
});

test('une disposition 14 × 7 conserve toutes ses cases, leur ordre et ses widgets', () => {
  const pages = [page('accueil', rectangle(14, 7).reverse())];
  const brut = document(pages);
  brut.reglages = { grilleAccueil: '14x7' };
  const { disposition, avertissements } = normaliser(brut);
  assert.deepEqual(disposition.pages, pages);
  assert.deepEqual(disposition.widgets, brut.widgets);
  assert.equal(avertissements, undefined);
  assert.equal(disposition.reglages.grilleAccueil, '14x8');
  assert.deepEqual(normaliser(disposition).disposition, disposition);

  const hors = document([page('accueil', [element('bas', 0, 7)])]);
  hors.reglages = brut.reglages;
  assert.match(valider(hors, { lectureHistorique: true }).erreurs.join(' '), /hors grille/);
});

test('la grille 14 × 8 accepte deux moyens et un grand dans la même colonne', () => {
  assert.equal(LIGNES_ACCUEIL, 8);
  assert.deepEqual([GRILLE.colonnes, GRILLE.lignes], [14, 8]);
  const pages = [page('accueil', [
    element('moyen-a', 10, 0, 4, 2),
    element('moyen-b', 10, 2, 4, 2),
    element('grand', 10, 4, 4, 4),
  ])];
  const brut = document(pages);
  const resultat = valider(brut);
  assert.equal(resultat.ok, true, resultat.erreurs?.join(' '));
  assert.deepEqual(resultat.disposition.pages, pages);
  assert.deepEqual(normaliser(resultat.disposition).disposition.pages, pages);
});

test('la migration réserve les voisins et départage les cases libres à égale distance par rangée puis colonne', () => {
  const ancienne = element('ancien', 5, 9);
  const voisin = element('voisin', 5, 7);
  const brut = document([page('accueil', [ancienne, voisin])]);
  assert.deepEqual(normaliser(brut).disposition.pages[0].elements, [{ ...ancienne, col: 5, lig: 6 }, voisin]);
  const voisinHaut = element('haut', 5, 6);
  brut.widgets.haut = brut.widgets.voisin;
  brut.pages[0].elements.push(voisinHaut);
  assert.deepEqual(normaliser(brut).disposition.pages[0].elements, [{ ...ancienne, col: 4, lig: 7 }, voisin, voisinHaut]);
  assert.equal(ancienne.lig, 9);
});

test('les suites privées suivent leur source dans les profils et gardent les piles', () => {
  const pleine = rectangle(12, LIGNES_ACCUEIL);
  const pile = element('pile', 1, LIGNES_ACCUEIL, 3, 2, 'pile');
  const brut = document([page('accueil', [element('public', 0, 0)]), page('privee', [...pleine, pile], true),
    page('privee-suite', [element('autre', 0, 0)], true)]);
  brut.piles = { pile: { widgets: ['case-0', 'case-1'], label: 'Pile fictive', auto: true } };
  brut.profils = [{ id: 'selection', nom: 'Sélection', icone: 'grille', public: false, pages: ['privee'] }];
  const { disposition } = normaliser(brut);
  assert.deepEqual(disposition.pages.map(p => p.id), ['accueil', 'privee', 'privee-suite-2', 'privee-suite']);
  assert.deepEqual(disposition.pages[1].elements, pleine);
  assert.deepEqual(disposition.pages[2], page('privee-suite-2', [{ ...pile, col: 0, lig: 0 }], true));
  assert.deepEqual(disposition.profils.find(p => p.id === 'selection').pages, ['privee', 'privee-suite-2']);
  assert.deepEqual(disposition.piles.pile.widgets, brut.piles.pile.widgets);
  assert.equal(disposition.piles.pile.auto, true);
  assert.deepEqual(projectionPublique(disposition).pages.map(p => p.id), ['accueil']);
  assert.deepEqual(normaliser(disposition).disposition, disposition);
});

test('un widget historique de 10 × 9 conserve sa largeur et sa configuration', () => {
  // Le dessin historique dépassait le fond de la grille, tout en restant dans les seize rangées de stockage.
  const ancien = element('grand', 2, 7, 10, 9);
  const brut = document([page('accueil', [ancien])]);
  brut.widgets.grand.label = 'Grand widget fictif';
  const { disposition, avertissements } = normaliser(brut);
  assert.deepEqual(disposition.pages[0].elements, [{ ...ancien, lig: 0, h: 8 }]);
  assert.deepEqual(disposition.widgets.grand, brut.widgets.grand);
  assert.match(avertissements.join(' '), /10 × 9.*10 × 8/);
  brut.widgets.grand.type = 'sorties';
  assert.equal(valider(brut, { lectureHistorique: true }).ok, false);
});

test('Conteneurs au bas de la grille historique est réduit avant le contrôle des bornes', () => {
  const ancien = element('conteneurs', 2, 12, 4, 6);
  const brut = document([page('accueil', [element('lecture', 0, 0)]), page('privee', [ancien], true)]);
  brut.widgets.conteneurs.type = 'prive-conteneurs';
  const { disposition } = normaliser(brut);
  assert.deepEqual(disposition.pages[1].elements, [{ ...ancien, lig: 4, h: 4 }]);
  assert.deepEqual(valider(disposition).disposition.pages, disposition.pages);
  assert.match(valider(brut).erreurs.join(' '), /hors grille/);
});

test('la lecture refuse les chevauchements historiques et toute écriture applique les bornes 14 × 8', () => {
  const coin = element('coin', 13, LIGNES_ACCUEIL - 1);
  const brut = document([page('accueil', [coin])]);
  assert.equal(valider(brut).ok, true);
  for (const reglages of [{}, { grilleMoyenne: true }, { grilleAccueil: '14x7' }, { grilleAccueil: '14x8' }]) {
    const hors = { ...brut, reglages, pages: [page('accueil', [{ ...coin, lig: LIGNES_ACCUEIL }])] };
    assert.match(valider(hors).erreurs.join(' '), /hors grille/);
  }
  assert.match(valider({ ...brut, pages: [page('accueil', [{ ...coin, col: 14 }])] }).erreurs.join(' '), /hors grille/);
  const chevauchement = document([page('accueil', [element('a', 1, LIGNES_ACCUEIL, 2, 2), element('b', 2, LIGNES_ACCUEIL + 1)])]);
  assert.match(valider(chevauchement, { lectureHistorique: true }).erreurs.join(' '), /chevauche/);
  const chevauchementValide = document([page('accueil', [coin, { ...coin, id: 'autre' }])]);
  assert.match(valider(chevauchementValide).erreurs.join(' '), /chevauche/);
});
