// Accueil façon iPad : rythme de grille, Dock et recherche tirés des jetons.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { calculerGrille } from '../web/public/grille-accueil.js';

const css = readFileSync(new URL('../web/public/style.css', import.meta.url), 'utf8').replace(/\/\*[\s\S]*?\*\//g, '');
const regles = (motif) => [...css.matchAll(/([^{}]+)\{([^{}]*)\}/g)].filter(([, selecteur]) => motif.test(selecteur));

test('les widgets de l’accueil sont espacés comme sur un iPad, sans toucher au portrait à hauteur fixe', () => {
  // Sur l’accueil iPad, l’écart vaut environ 17 à 22 % d’un petit widget (Apple : 120 + 20 + 120 = 260 pt sur iPad mini).
  const cas = [
    ['téléphone', calculerGrille(390, 844, 718), 4],
    ['iPad mini debout', calculerGrille(744, 1133, 1007), 4],
    ['tablette debout réduite', calculerGrille(1093, 1573, 1447, 0, 0.75), 8],
    ['paysage de référence', calculerGrille(1280, 800, 674), 12],
  ];
  for (const [nom, grille, cols] of cas) {
    assert.equal(grille.cols, cols, nom);
    assert.equal(grille.gap, 20, `${nom} : écart`);
    assert.ok(grille.gap / grille.cell >= .15, `${nom} : écart ${grille.gap} pour une case de ${grille.cell}`);
  }
  // Portrait à 14 lignes (grand écran vertical) : la hauteur décide, l’écart reste serré pour garder des cases lisibles.
  const portrait = calculerGrille(1080, 1920, 1794);
  assert.equal(portrait.portrait, true);
  assert.equal(portrait.gap, 12);
  assert.equal(portrait.cell, 112);
  assert.equal(calculerGrille(1280, 800, 674).cell, 76, 'paysage de référence inchangé');
});

test('le Dock suit le rayon de Dock et respecte la zone sûre', () => {
  // Règles dont le sujet est le Dock lui-même (pas ses icônes ni ses vignettes).
  const surDock = (selecteur) => selecteur.split(',').some((partie) => /#dock(?::[\w-]+(?:\([^)]*\))?)*\s*$/.test(partie.trim()));
  const rayons = [...css.matchAll(/([^{}]+)\{([^{}]*)\}/g)].filter(([, selecteur]) => surDock(selecteur)).flatMap(([, selecteur, corps]) =>
    [...corps.matchAll(/border-radius:\s*([^;]+)/g)].map(([, valeur]) => [selecteur.trim(), valeur.trim()]));
  assert.ok(rayons.length > 0);
  for (const [selecteur, valeur] of rayons) assert.equal(valeur, 'var(--rayon-dock)', selecteur);
  const base = regles(/^\s*#dock\s*$/).map(([, , corps]) => corps).join(';');
  assert.match(base, /bottom: calc\(8px \+ env\(safe-area-inset-bottom, 0px\)\)/);
});

test('la recherche prend la forme d’une feuille et distingue la sélection du focus', () => {
  const feuille = regles(/^\s*\.recherche-rapide\s*$/).map(([, , corps]) => corps).join(';');
  assert.match(feuille, /border-radius: var\(--rayon-feuille\)/);
  assert.match(feuille, /box-shadow: var\(--ombre-flottante\)/);
  const selection = regles(/\.recherche-action[^,]*\.selectionne/);
  assert.ok(selection.length > 0);
  for (const [selecteur, corps] of selection) assert.doesNotMatch(corps, /outline/, `${selecteur.trim()} : la sélection n’est pas un anneau de focus`);
  const focus = regles(/\.recherche-action:focus-visible/).map(([, , corps]) => corps).join(';');
  assert.match(focus, /outline: var\(--focus-largeur\) solid var\(--focus\)/);
});
