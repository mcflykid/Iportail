import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { valider } from '../server/disposition.js';
import test from 'node:test';
import { calculerGrille, projeterPage, preparerEditionPortrait, restituerEditionPortrait } from '../web/public/grille-accueil.js';
import { lireOuvertureApps, choisirOuvertureApps } from '../web/public/fenetres.js';

const disposition = JSON.parse(readFileSync(new URL('./exemples/catalogue.json', import.meta.url)));

test('le mode est local au navigateur, validé et plein écran par défaut', async () => {
  const valeurs = new Map([['nexus-fenetre-maison', '{"x":1,"y":2,"w":500,"h":400}']]);
  globalThis.localStorage = { getItem: (cle) => valeurs.get(cle), setItem: (cle, valeur) => valeurs.set(cle, valeur) };
  assert.equal(lireOuvertureApps(), 'plein-ecran');
  assert.equal(await choisirOuvertureApps('autre'), false);
  assert.equal(await choisirOuvertureApps('fenetres'), true);
  assert.equal(lireOuvertureApps(), 'fenetres');
  assert.ok([...valeurs.values()].includes('fenetres'));
  assert.equal(valeurs.get('nexus-fenetre-maison'), '{"x":1,"y":2,"w":500,"h":400}');
  assert.equal(await choisirOuvertureApps('plein-ecran'), true);
});

test('les fenêtres de référence donnent des cases carrées dans la zone d’accueil', () => {
  const tailles = [
    [1080, 1920, 8, 14, 112], [900, 1260, 8, 14, 65],
    [1920, 1080, 12, 6, 76], [2560, 1440, 12, 6, 76],   // la grille ne grossit pas : du vide sur les côtés
    [1366, 768, 12, 6, 76], [1280, 720, 12, 6, 71],
    // Format de référence du propriétaire (25 novembre 2026) : 12 colonnes sur 6 lignes de cases moyennes en 1280 × 800.
    [1280, 800, 12, 6, 76],
  ];
  for (const [largeur, hauteur, cols, lignes, cell] of tailles) {
    const grille = calculerGrille(largeur, hauteur, hauteur - 126);
    assert.deepEqual([grille.cols, grille.lignes, grille.cell], [cols, lignes, cell], largeur + '×' + hauteur);
    assert.ok(cols * cell + (cols - 1) * grille.gap <= largeur - 40);
    assert.ok(lignes * cell + (lignes - 1) * grille.gap <= hauteur - 126 - 64);
  }
  assert.equal(calculerGrille(900, 1259, 1133).portrait, false);
  assert.equal(calculerGrille(899, 1920, 1794).portrait, false);
  assert.equal(calculerGrille(3840, 2160, 2034).cols, 12, 'quelle que soit la taille, 12 colonnes en paysage');
});

const original = [{ id: 'reseau', type: 'widget', col: 2, lig: 0, w: 10, h: 6 },
  { id: 'horloge', type: 'widget', col: 10, lig: 6, w: 2, h: 2 },
  { id: 'app', type: 'app', col: 7, lig: 13, w: 1, h: 1 }];

test('projection et édition portrait préservent les données de la disposition', () => {
  const modele = { pages: [{ id: 'page', elements: structuredClone(original) }] };
  const projetes = projeterPage(original, 8);
  assert.deepEqual(projetes.map(({ col, lig, w }) => [col, lig, w]), [[0, 0, 8], [0, 6, 2], [7, 13, 1]]);
  const edition = preparerEditionPortrait(modele, 8);
  assert.deepEqual(modele.pages[0].elements, projetes);
  assert.deepEqual(restituerEditionPortrait(modele, edition).pages[0].elements, original);
  modele.pages[0].elements[1].lig = 12;
  const modifiee = restituerEditionPortrait(modele, edition).pages[0].elements;
  assert.equal(modifiee[0].w, 10);
  assert.equal(modifiee[1].lig, 12);
  assert.deepEqual(projeterPage(modifiee, 8), modele.pages[0].elements);
  assert.equal(modele.pages[0].elements[0].w, 8);
});

test('les pages de la disposition livrée se projettent sans chevauchement ni perte', () => {
  for (const [largeur, hauteur] of [[1080, 1920], [900, 1260], [1920, 1080], [2560, 1440], [1366, 768], [1280, 720]]) {
    const { cols, portrait } = calculerGrille(largeur, hauteur, hauteur - 126);
    for (const page of disposition.pages) {
      const places = projeterPage(page.elements, cols);
      assert.equal(places.length, page.elements.length);
      const cases = new Set();
      for (const { col, lig, w, h } of places) {
        assert.ok(col >= 0 && lig >= 0 && col + w <= cols);
        if (portrait) assert.ok(lig + h <= 14);
        for (let x = col; x < col + w; x++) for (let y = lig; y < lig + h; y++) {
          const cle = x + ':' + y;
          assert.equal(cases.has(cle), false, largeur + '×' + hauteur + ' ' + page.id);
          cases.add(cle);
        }
      }
    }
  }
});

test('les déplacements et redimensionnements portrait s’enregistrent au format v3', () => {
  const brouillon = structuredClone(disposition);
  const page = { id: 'large-essai', prive: true, elements: [] };
  brouillon.pages.push(page);
  brouillon.widgets['large-essai'] = { type: 'lecture', label: 'Lecture fictive', config: {} };
  page.elements = [{ type: 'widget', id: 'large-essai', col: 2, lig: 0, w: 10, h: 6 }];
  const avant = structuredClone(brouillon);
  const edition = preparerEditionPortrait(brouillon, 8);
  assert.deepEqual(restituerEditionPortrait(brouillon, edition), avant);
  Object.assign(page.elements[0], { lig: 8 });
  const enregistrement = valider(restituerEditionPortrait(brouillon, edition));
  assert.equal(enregistrement.ok, true, enregistrement.erreurs?.join(' '));
  assert.deepEqual(enregistrement.disposition.pages.find(({ id }) => id === page.id).elements[0],
    { type: 'widget', id: 'large-essai', col: 0, lig: 8, w: 10, h: 6 });
  Object.assign(page.elements[0], { w: 4, col: 4 });
  assert.equal(valider(restituerEditionPortrait(brouillon, edition)).ok, true);
});
