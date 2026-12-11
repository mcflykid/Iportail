import { styleFenetre } from './sources-reglages.mjs';
// Gabarit commun des fenêtres : un seul seuil de navigation compacte (760 px utiles),
// partagé entre CSS et JavaScript, et un seul trait d’accueil pour les apps du socle.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { SEUIL_COMPACT, estCompact } from '../web/public/seuils.js';

const lire = (chemin) => readFileSync(new URL('../' + chemin, import.meta.url), 'utf8');
const sansCommentaires = (texte) => texte.replace(/\/\*[\s\S]*?\*\//g, '');

test('le seuil compact vaut 760 px, comme le jeton --seuil-compact', () => {
  assert.equal(SEUIL_COMPACT, 760);
  assert.equal(estCompact(760), true);
  assert.equal(estCompact(761), false);
  assert.match(lire('web/public/jetons.css'), /--seuil-compact: 760px;/);
});

test('les fenêtres du socle basculent en un volet au même seuil', () => {
  // Conteneurs de navigation des fenêtres : barre latérale + détail au-dessus, un volet en dessous.
  const attendus = [
    ['web/admin/fenetre-reglages.css', /@container reglages \((max|min)-width: ?(\d+)px\)/g],
    ['web/public/style.css', /@container (?:visiteur|actualites) \((max)-width: ?(\d+)px\)/g],
    ['web/public/app-source.css', /@container app-source \((max|min)-width: ?(\d+)px\)/g],
  ];
  for (const [fichier, motif] of attendus) {
    const trouves = [...sansCommentaires(fichier === 'web/admin/fenetre-reglages.css' ? styleFenetre() : lire(fichier)).matchAll(motif)];
    assert.ok(trouves.length, `${fichier} : aucun seuil de fenêtre`);
    for (const [requete, borne, valeur] of trouves) {
      assert.equal(Number(valeur), borne === 'max' ? 760 : 761, `${fichier} : ${requete}`);
    }
  }
  for (const fichier of ['web/admin/fenetre-reglages.js', 'web/public/composants-ios.js']) {
    const source = lire(fichier);
    assert.match(source, /from '\/app\/seuils\.js'/, `${fichier} importe le seuil commun`);
    assert.doesNotMatch(source, /<=\s*(?:720|760)\b/, `${fichier} : seuil écrit en dur`);
  }
});

test('les apps du socle gardent le trait d’accueil commun, toujours visible', () => {
  const css = sansCommentaires(lire('web/public/style.css'));
  const variantes = [...css.matchAll(/([^{}]*\.trait-accueil::before)\s*\{([^}]*)\}/g)]
    .filter(([, selecteur, corps]) => /fenetre/.test(selecteur) && /background|height/.test(corps))
    .map(([, selecteur]) => selecteur.trim());
  assert.deepEqual(variantes, [], 'aucune app du socle ne redessine le trait d’accueil');
});

test('les en-têtes laissent la place de la capsule partout où elle est visible', () => {
  const style = sansCommentaires(lire('web/public/style.css'));
  const reglages = sansCommentaires(styleFenetre());
  // Fenêtre agrandie sans survol : la capsule reste visible, la barre d’app lui garde sa place.
  // La réserve est une variable : les autres barres la prennent en marge intérieure, la barre d’app commune décale son début.
  assert.match(style, /@media \(hover: none\) \{[^@]*\.fenetre-portail\.fenetre-plein-ecran:not\(\.app-plein-ecran\) \.barre-fenetre \{ --reserve-capsule: max\(62px, 5%\); \}\s*\.fenetre-portail\.fenetre-plein-ecran:not\(\.app-plein-ecran\) \.barre-fenetre:not\(\.barre-app\) \{ padding-inline-start: var\(--reserve-capsule\); \}/);
  assert.match(style, /\.fenetre-portail:not\(\.fenetre-plein-ecran\) \.barre-fenetre \{ touch-action: none; --reserve-capsule: max\(62px, 5%\); \}/);
  assert.match(sansCommentaires(lire('web/public/apps-apparence.css')), /\.barre-app > \.barre-app-debut \{[^}]*margin-inline-start: var\(--reserve-capsule, 0px\)/);
  // Réglages en un volet : la barre du bouton Retour commence après la capsule, en fenêtre comme agrandie au toucher.
  assert.match(reglages, /@container reglages \(max-width: 760px\) \{\s*#reglages:not\(\.fenetre-plein-ecran\) \.ios-surface \.ios-fenetre \.ios-barre \{ padding-inline-start: 62px; \}/);
  assert.match(reglages, /@media \(hover: none\) \{[\s\S]*#reglages\.fenetre-plein-ecran:not\(\.app-plein-ecran\) \.ios-surface \.ios-fenetre \.ios-barre \{ padding-inline-start: 62px; \}/);
});

test('les apps du socle utilisent la police système des jetons, sans police nommée', () => {
  // Inter n’est pas fournie par Iportail : elle n’existe que si l’appareil l’a installée, sinon le rendu change d’un appareil à l’autre.
  for (const fichier of ['web/public/style.css', 'web/public/apps-apparence.css']) {
    assert.doesNotMatch(sansCommentaires(lire(fichier)), /font-family:\s*Inter\b/, fichier);
  }
});

test('les titres du socle ont une échelle compacte distincte du texte et des mesures', () => {
  const jetons = sansCommentaires(lire('web/public/jetons.css'));
  const style = sansCommentaires(lire('web/public/style.css'));
  const barre = sansCommentaires(lire('web/public/apps-apparence.css'));
  const reglages = sansCommentaires(styleFenetre());
  assert.match(jetons, /--echelle-titres:\s*\.92/);
  assert.match(jetons, /--texte-grand-titre:\s*2rem/);
  assert.match(jetons, /--texte-titre:\s*1\.25rem/);
  assert.match(style, /--val-taille:\s*16px;\s*--titre-taille:\s*12px/);
  assert.match(barre, /\.barre-app-titre[\s\S]*?font-size:\s*var\(--texte-barre-app, 16px\)/);
  assert.match(reglages, /\.ios-hero h2[\s\S]*?calc\(22px \* var\(--echelle-titres, \.92\) \* var\(--echelle-texte, 1\)\)/);
  assert.match(reglages, /\.ios-titre-barre[\s\S]*?calc\(17px \* var\(--echelle-titres, \.92\) \* var\(--echelle-texte, 1\)\)/);
});
