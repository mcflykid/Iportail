import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { valider } from '../server/disposition.js';
import test from 'node:test';
import { calculerGrille, empreinteGrille, mesuresPistes, placementAffiche } from '../web/public/grille-accueil.js';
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

test('la grille 14 × 8 reste la référence en paysage et dans l’éditeur', () => {
  for (const [largeur, hauteur] of [[1440, 900], [1180, 820], [820, 1180], [744, 1133], [2560, 1440], [1366, 768], [744, 600]]) {
    assert.deepEqual(calculerGrille(largeur, hauteur, { edition: hauteur > largeur }), { compacte: false, placee: true, cols: 14, lignes: 8 }, `${largeur} × ${hauteur}`);
  }
  for (const [largeur, hauteur] of [[743, 600], [744, 599], [390, 844], [1180, 599]]) {
    assert.equal(calculerGrille(largeur, hauteur, { largeur: 1000 }).placee, false, 'le seuil suit le viewport avant le zoom');
    assert.deepEqual(calculerGrille(largeur, hauteur, { edition: true }), { compacte: true, placee: true, cols: 14, lignes: 8 });
  }
});

test('la consultation compacte réempile une copie visuelle sans muter le placement sauvegardé', () => {
  const element = Object.freeze({ id: 'lecture', type: 'widget', col: 4, lig: 5, w: 10, h: 2 });
  const dispositionAvant = { ...element };
  assert.deepEqual(placementAffiche(element, calculerGrille(390, 844)), { gridColumn: 'span 4', gridRow: 'span 2' });
  assert.deepEqual(placementAffiche(element, calculerGrille(390, 844, { edition: true })),
    { gridColumn: '5 / span 10', gridRow: '6 / span 2' });
  assert.deepEqual(placementAffiche(element, calculerGrille(820, 1180, { edition: true })),
    { gridColumn: '5 / span 10', gridRow: '6 / span 2' });
  assert.deepEqual(element, dispositionAvant);
});

test('le catalogue fictif garde tous ses rectangles et leur ordre dans les formats placés', () => {
  const identifiants = (pages) => pages.map(({ id, elements }) =>
    [id, elements.map(({ type, id }) => [type, id])]);
  const attendus = identifiants(disposition.pages);
  for (const [largeur, hauteur] of [[1440, 900], [1180, 820], [820, 1180], [390, 844]]) {
    const grille = calculerGrille(largeur, hauteur, { edition: true });
    const modele = valider(disposition, { lectureHistorique: true });
    assert.equal(modele.ok, true, modele.erreurs?.join(' '));
    assert.deepEqual(identifiants(modele.disposition.pages), attendus);
    for (const page of modele.disposition.pages) {
      const cases = new Set();
      for (const element of page.elements) {
        const { col, lig, w, h } = element;
        assert.ok(col >= 0 && lig >= 0 && col + w <= grille.cols && lig + h <= grille.lignes);
        assert.deepEqual(placementAffiche(element, grille), { gridColumn: `${col + 1} / span ${w}`, gridRow: `${lig + 1} / span ${h}` });
        for (let x = col; x < col + w; x++) for (let y = lig; y < lig + h; y++) {
          const cle = x + ':' + y;
          assert.equal(cases.has(cle), false, page.id);
          cases.add(cle);
        }
      }
    }
    assert.deepEqual(valider(modele.disposition).disposition.pages, modele.disposition.pages);
  }
});

test('le document Safari autonome intègre la feuille de grille dans son style', async () => {
  const { html } = await import('./accueil-98-navigateur.mjs');
  const css = readFileSync(new URL('../web/public/accueil-grille.css', import.meta.url), 'utf8');
  const style = html.match(/<style>([\s\S]*?)<\/style>/)?.[1];
  assert.ok(style?.includes(css), 'la feuille de grille doit être présente dans le style intégré');
  assert.doesNotMatch(html, /<link[^>]+href="\/app\/accueil-grille\.css"/);
});

test('le pas et l’emprise du fantôme utilisent les pistes explicites dans le même repère sous zoom', () => {
  const style = { gridTemplateColumns: '80px 80px', gridTemplateRows: '60px 60px', gridAutoRows: '90px', columnGap: '16.25px', rowGap: '30px' };
  const pistes = mesuresPistes(style, .8);
  assert.deepEqual(pistes, { largeur: 64, hauteur: 48, ecartX: 13, ecartY: 24 });
  assert.deepEqual(empreinteGrille(4, 2, pistes), { largeur: 295, hauteur: 120 });
  assert.deepEqual(empreinteGrille(1, 1, pistes), { largeur: 64, hauteur: 48 });
});

test('les hauteurs Petit, Moyen et Grand restent celles de la version 0.2.42 sur les écrans hauts', () => {
  const css = readFileSync(new URL('../web/public/accueil-grille.css', import.meta.url), 'utf8');
  const regle = css.match(/#ecran\.grille-placee:not\(\.grille-compacte, :has\(\.bibliotheque-active\)\) #pages > \.page-grille \{([^}]+)\}/)?.[1];
  assert.match(regle, /grid-template-columns: repeat\(var\(--cols\), var\(--case-accueil\)\)/);
  assert.match(regle, /grid-template-rows: repeat\(var\(--lignes\), var\(--case-accueil\)\)/);
  assert.match(regle, /gap: var\(--ecart-accueil\)/);
  const plafond = Number(regle.match(/--case-accueil: calc\((\d+) \* var/)?.[1]);
  const ecart = Number(regle.match(/--ecart-accueil: calc\((\d+) \* var/)?.[1]);
  assert.equal(plafond, 76);
  assert.equal(ecart, 20);
  for (const disponible of [748, 900, 1200]) {
    const hauteur = Math.min(plafond, (disponible - 7 * ecart) / 8);
    for (const [nom, w, h, largeur, attendu] of [['Petit', 2, 2, 172, 172], ['Moyen', 4, 2, 364, 172], ['Grand', 4, 4, 364, 364]]) {
      const taille = empreinteGrille(w, h, { hauteur, largeur: hauteur, ecartX: ecart, ecartY: ecart });
      assert.equal(taille.hauteur, attendu, nom);
      assert.equal(taille.largeur, largeur, nom);
    }
  }
});

for (const [largeur, hauteur] of [[768, 1024], [820, 1180], [834, 1194], [1024, 1366]]) {
  test(`rotation ${largeur} × ${hauteur} : carrés, ordre, séparation privée et pages sans perte`, async () => {
    const { pagesAffichees } = await import('../web/public/grille-accueil.js');
    const portrait = calculerGrille(largeur, hauteur);
    const paysage = calculerGrille(hauteur, largeur);
    assert.deepEqual([portrait.cols, portrait.lignes], [8, 12]);
    assert.deepEqual([paysage.cols, paysage.lignes], [14, 8]);
    function cote(l, h, grille, zoom) {
      const facteur = Math.min(zoom, (l - 52) / (96 * grille.cols - 20), (h - 72 - 132 * zoom) / (96 * grille.lignes - 20));
      return 76 * facteur;
    }
    const ratio = cote(largeur, hauteur, portrait, 1) / cote(hauteur, largeur, paysage, Math.min(1, hauteur / 1280, largeur / 800));
    assert.ok(Math.abs(1 - ratio) <= .1, String(ratio));
    const elements = Array.from({ length: 28 }, (_, i) => ({
      type: 'widget', id: String(i), col: (i % 7) * 2, lig: Math.floor(i / 7) * 2, w: 2, h: 2,
    }));
    const pages = [{ i: 0, p: { id: 'public', elements: elements.toReversed() } },
      { i: 3, p: { id: 'prive', prive: true, elements: [{ ...elements[0], id: 'secret' }] } }];
    const avant = structuredClone(pages);
    const resultat = pagesAffichees(pages, portrait);
    assert.deepEqual(resultat.map(({ i, p }) => [i, p.id, Boolean(p.prive), p.elements.length]),
      [[0, 'public', false, 24], [0, 'public', false, 4], [3, 'prive', true, 1]]);
    assert.deepEqual(resultat.flatMap(({ p }) => p.elements.map(e => e.id)), [...elements.map(e => e.id), 'secret']);
    for (const { p } of resultat) {
      const cases = new Set();
      let dernier = -1;
      for (const { col, lig, w, h } of p.elements) {
        assert.ok(col >= 0 && lig >= 0 && col + w <= portrait.cols && lig + h <= portrait.lignes);
        assert.ok(lig * portrait.cols + col > dernier);
        dernier = lig * portrait.cols + col;
        for (let y = lig; y < lig + h; y++) for (let x = col; x < col + w; x++) {
          const cle = y * portrait.cols + x;
          assert.equal(cases.has(cle), false);
          cases.add(cle);
        }
      }
    }
    assert.deepEqual(pagesAffichees(pages, paysage), avant);
    assert.deepEqual(pages, avant);
  });
}

test('le portrait garde l’ordre même quand une petite icône pourrait remonter dans un trou', async () => {
  const { pagesAffichees } = await import('../web/public/grille-accueil.js');
  const elements = [[6, 4], [4, 2], [1, 1], [4, 4]].map(([w, h], i) => ({ w, h, col: [0, 6, 10, 6][i], lig: i === 3 ? 2 : 0 }));
  const [{ p }] = pagesAffichees([{ p: { elements }, i: 0 }], calculerGrille(820, 1180));
  assert.deepEqual(p.elements.map(e => [e.col, e.lig, e.w, e.h]), [[0, 0, 6, 4], [0, 4, 4, 2], [4, 4, 1, 1], [4, 5, 4, 4]]);
});

test('un widget large prend son plus large format autorisé sans modifier la source', async () => {
  const { pagesAffichees } = await import('../web/public/grille-accueil.js');
  const source = Object.freeze({ col: 0, lig: 0, w: 10, h: 2, id: 'large' });
  const [{ p }] = pagesAffichees([{ p: { elements: [source] }, i: 0 }], calculerGrille(768, 1024),
    () => [[4, 2], [10, 2], [6, 4]]);
  assert.deepEqual(p.elements, [{ ...source, w: 6, h: 4 }]);
  assert.equal(source.w, 10);
});

test('une modification en portrait reste dans la grille source et change l’ordre sur les deux vues', async () => {
  const { pagesAffichees } = await import('../web/public/grille-accueil.js');
  const pages = [{ i: 0, p: { id: 'source', elements: [
    { id: 'a', col: 4, lig: 0, w: 2, h: 2 }, { id: 'b', col: 8, lig: 0, w: 2, h: 2 },
  ] } }];
  const edition = pagesAffichees(pages, calculerGrille(820, 1180, { edition: true }));
  assert.equal(edition, pages);
  Object.assign(edition[0].p.elements[1], { col: 0, w: 4 });
  for (const grille of [calculerGrille(820, 1180), calculerGrille(1180, 820)]) {
    const [{ p }] = pagesAffichees(pages, grille);
    assert.deepEqual(p.elements.toSorted((a, b) => a.col - b.col).map(e => [e.id, e.w]), [['b', 4], ['a', 2]]);
  }
});
