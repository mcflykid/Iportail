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

test('les fenêtres de référence et les deux orientations de l’iPad utilisent 14 × 8', () => {
  for (const [largeur, hauteur] of [[1440, 900], [1180, 820], [820, 1180], [744, 1133], [2560, 1440], [1366, 768], [744, 600]]) {
    assert.deepEqual(calculerGrille(largeur, hauteur), { compacte: false, placee: true, cols: 14, lignes: 8 }, `${largeur} × ${hauteur}`);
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
  assert.deepEqual(placementAffiche(element, calculerGrille(820, 1180)),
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
