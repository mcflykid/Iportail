import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { bornerFenetre, modifierFenetre } from '../web/public/geometrie-fenetre.js';
import { directionPage, raccourciRecherche } from '../web/public/navigation-clavier.js';

const lire = (chemin) => readFileSync(new URL('../' + chemin, import.meta.url), 'utf8');
const ecran = { largeur: 800, hauteur: 600 };
const cadre = { x: 100, y: 100, w: 500, h: 360 };

test('le redimensionnement par un coin conserve les bords opposés et respecte le minimum', () => {
  assert.deepEqual(modifierFenetre(cadre, 'no', 380, 300, ecran),
    { x: 280, y: 240, w: 320, h: 220 });
  assert.deepEqual(modifierFenetre(cadre, 'se', 500, 500, ecran),
    { x: 100, y: 100, w: 700, h: 500 });
});

test('une géométrie mémorisée est ramenée dans la fenêtre après un changement d’écran', () => {
  assert.deepEqual(bornerFenetre({ x: 700, y: -20, w: 1200, h: 900 }, ecran),
    { x: 0, y: 0, w: 800, h: 600 });
  assert.equal(bornerFenetre({ ...cadre, w: '500' }, ecran), null);
  assert.deepEqual(modifierFenetre(cadre, 'deplacer', -800, 900, ecran),
    { x: 0, y: 240, w: 500, h: 360 });
});

test('Spotlight accepte slash et Ctrl/Commande + Espace, même avec une disposition différente', () => {
  assert.equal(raccourciRecherche({ key: '/' }), true);
  assert.equal(raccourciRecherche({ key: ' ', ctrlKey: true }), true);
  assert.equal(raccourciRecherche({ code: 'Space', metaKey: true }), true);
  assert.equal(raccourciRecherche({ key: 'k', metaKey: true }), true);
  assert.equal(raccourciRecherche({ key: '/', ctrlKey: true }), false);
  assert.equal(raccourciRecherche({ key: ' ', ctrlKey: true, altKey: true }), false);
});

test('les raccourcis respectent un champ en cours de saisie et les flèches modifiées', () => {
  const target = { closest: () => ({}) };
  assert.equal(raccourciRecherche({ key: '/', target }), false);
  assert.equal(directionPage({ key: 'ArrowRight', target }), 0);
  assert.equal(directionPage({ key: 'ArrowLeft' }), -1);
  assert.equal(directionPage({ key: 'ArrowRight' }), 1);
  assert.equal(directionPage({ key: 'ArrowRight', shiftKey: true }), 0);
});

test('les commandes sont des boutons nommés et les flèches commandent la région des pages', () => {
  const accueil = lire('web/public/index.html');
  assert.match(accueil, /<button[^>]+aria-label="Page précédente"[^>]+aria-controls="pages"/);
  assert.match(accueil, /<button[^>]+aria-label="Page suivante"[^>]+aria-controls="pages"/);
  const fenetres = lire('web/public/fenetres.js');
  assert.match(fenetres, /role: 'group', 'aria-label': 'Commandes de la fenêtre'/);
  assert.match(fenetres, /'aria-label': 'Accueil'/);
  assert.match(fenetres, /showModal\(/);
});

test('les pastilles, le trait et les flèches possèdent une cible tactile suffisante', () => {
  const css = lire('web/public/style.css');
  // Commandes de fenêtre : cible iPad de 44 px (jeton --cible), pastille visible de 16 px.
  assert.match(css, /\.commande-fenetre\s*\{[^}]*width: var\(--cible-tactile, var\(--cible\)\);[^}]*height: var\(--cible-tactile, var\(--cible\)\)/);
  assert.match(css, /\.trait-accueil\s*\{[^}]*height: 28px/);
  assert.match(css, /\.page-fleche\s*\{[^}]*min-width: 36px;[^}]*min-height: 36px/);
});

test('les flèches de page centrent un chevron dessiné dans la grille, sans glyphe texte', () => {
  const accueil = lire('web/public/index.html');
  assert.match(accueil, /<button id="page-precedente" class="page-fleche"[^>]*>\s*<\/button>/);
  assert.match(accueil, /<button id="page-suivante" class="page-fleche"[^>]*>\s*<\/button>/);
  const css = lire('web/public/style.css');
  assert.match(css, /\.page-fleche\s*\{[^}]*place-items:\s*center\s*;/);
  assert.match(css, /\.page-fleche:not\(\[hidden\]\)\s*\{[^}]*display:\s*grid\s*;/);
  assert.match(css, /\.page-fleche::before\s*\{[^}]*content:\s*""\s*;[^}]*mask:\s*url\("data:image\/svg\+xml,[^"]+"\)\s+center\s*\//);
});

test('la géométrie reste utilisable sous les dimensions minimales et après restauration', () => {
  const petit = { largeur: 290, hauteur: 200 };
  assert.deepEqual(bornerFenetre(cadre, petit), { x: 0, y: 0, w: 290, h: 200 });
  assert.deepEqual(modifierFenetre(cadre, 'n', 10, -120, ecran), { x: 100, y: 0, w: 500, h: 460 });
});
