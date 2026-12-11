// Grille moyenne 12 × 6 : conversion des anciennes pages (éléments sous la 6e ligne), une seule fois.
import test from 'node:test';
import assert from 'node:assert/strict';
import { LIGNES_ACCUEIL } from '../web/public/accueil-modele.js';
import { grilleMoyenne } from '../server/grille-moyenne.js';
import { valider } from '../server/disposition.js';

const app = (id, col, lig) => ({ type: 'app', id, col, lig, w: 1, h: 1 });
const widget = (id, col, lig, w, h) => ({ type: 'widget', id, col, lig, w, h });
const chevauche = (a, b) => a.col < b.col + b.w && b.col < a.col + a.w && a.lig < b.lig + b.h && b.lig < a.lig + a.h;
const sain = (els) => els.every((a, i) => els.slice(i + 1).every((b) => !chevauche(a, b)));

test('une page qui tient en 6 lignes n’est pas touchée', () => {
  const page = { id: 'p', elements: [widget('h', 0, 0, 4, 2), widget('g', 4, 2, 4, 4), app('a', 11, 5)] };
  assert.deepEqual(grilleMoyenne([page]), [page]);
});

test('un élément sous la 6e ligne cherche d’abord une place libre dans la même page', () => {
  const page = { id: 'p', elements: [widget('h', 0, 0, 4, 2), app('a', 0, 6)] };
  const [res] = grilleMoyenne([page]);
  assert.equal(res.elements.length, 2);
  assert.ok(res.elements.every((e) => e.lig + e.h <= 6));
  assert.ok(sain(res.elements));
});

test('ce qui ne tient vraiment pas passe sur une page « suite » de même visibilité, juste après', () => {
  const pleine = Array.from({ length: 6 }, (_, i) => widget('w' + i, (i % 3) * 4, Math.floor(i / 3) * 3, 4, 3));   // 72 cases : page pleine
  const page = { id: 'privee', prive: true, elements: [...pleine, widget('en-trop', 0, 6, 4, 2)] };
  const pages = grilleMoyenne([page, { id: 'publique', elements: [app('x', 0, 0)] }]);
  assert.equal(pages.length, 3);
  assert.equal(pages[1].id, 'privee-suite');
  assert.equal(pages[1].prive, true);
  assert.deepEqual(pages[1].elements.map((e) => e.id), ['en-trop']);
  assert.equal(pages[2].id, 'publique');
  assert.equal(new Set(pages.map((p) => p.id)).size, 3, 'identifiants uniques');
});

test('une page illisible ou hors de la grille reste intacte (la validation la refusera)', () => {
  const horsGrille = { id: 'p', elements: [widget('w', 10, 7, 4, 2)] };
  assert.deepEqual(grilleMoyenne([horsGrille])[0], horsGrille);
  const illisible = { id: 'q', elements: [{ type: 'app', id: 'a', col: 1.5, lig: 8, w: 1, h: 1 }] };
  assert.deepEqual(grilleMoyenne([illisible])[0], illisible);
});

test('la validation convertit une seule fois : le marqueur reglages.grilleMoyenne est posé puis respecté', () => {
  const brut = { version: 3, rev: 1, apps: { a: { label: 'A', href: 'https://exemple.test/', icone: '/assets/icons/plex.png' } }, widgets: {}, dock: [],
    pages: [{ id: 'publique', elements: [{ type: 'app', id: 'a', col: 0, lig: LIGNES_ACCUEIL, w: 1, h: 1 }] }] };
  const une = valider(brut, { lectureHistorique: true });
  assert.equal(une.ok, true, JSON.stringify(une.erreurs));
  assert.equal(une.disposition.reglages.grilleMoyenne, true);
  assert.equal(une.disposition.pages[0].elements[0].lig, 0, 'la conversion historique a eu lieu avant la nouvelle grille');
  assert.deepEqual(valider(une.disposition, { lectureHistorique: true }).disposition, une.disposition);

  // Un fichier déjà converti garde une position sur la septième rangée.
  const dejaConverti = { ...brut, reglages: { grilleMoyenne: true }, pages: [{ id: 'publique', elements: [app('a', 0, 6)] }] };
  assert.deepEqual(valider(dejaConverti, { lectureHistorique: true }).disposition.pages, dejaConverti.pages);
  assert.match(valider(brut).erreurs.join(' '), /hors grille/);
});
