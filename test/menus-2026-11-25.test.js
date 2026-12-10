import { sourceEditeur } from './sources-reglages.mjs';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { descriptionWidget, couleurDuGroupe } from '../web/admin/galerie-widgets.js';

const lire = (chemin) => readFileSync(new URL('../' + chemin, import.meta.url), 'utf8');

test('galerie : chaque widget a une description et chaque famille une couleur stable', () => {
  assert.match(descriptionWidget('horloge'), /heure/);
  assert.match(descriptionWidget('prive-stats-cpu'), /courbe/);
  assert.ok(descriptionWidget('type-inconnu').length > 10, 'repli de description');
  assert.equal(couleurDuGroupe('Calendrier'), '#d92d20');
  assert.equal(couleurDuGroupe('Sonarr'), couleurDuGroupe('Sonarr'), 'teinte déduite du nom, donc stable');
  assert.match(couleurDuGroupe('Sonarr'), /^hsl\(\d+ 55% 38%\)$/);
});

test('fond d’une page : l’appui long entre en modification, le clic droit ouvre un petit menu (revue du 8/12/2026)', () => {
  const main = lire('web/public/main.js'), menu = lire('web/public/menu-contextuel.js');
  assert.match(main, /texte: 'Modifier l’écran d’accueil', action: \(\) => ouvrirReglages\(\{ actionInitiale: \[\{\}, 'edition'\] \}\)/);
  assert.match(main, /texte: 'Modifier le fond d’écran', action: \(\) => ouvrirReglages\(\{ actionInitiale: \[\{\}, 'fond'\] \}\)/);
  // Seul l’appui long garde le chemin direct ; le clic droit et la touche Menu passent par ouvrir().
  assert.equal(menu.match(/surFond\(\)/g).length, 1);
  assert.match(menu, /if \(fond\) \{ maintien = null; surFond\(\); \}/);
});

test('le menu widget affiche une rangée de pictogrammes de taille native (plus d’observateur sur le DOM)', () => {
  const editeur = sourceEditeur(), menu = lire('web/public/menu-contextuel.js');
  assert.ok(!editeur.includes('presenterTaillesContextuelles'), 'ancien contournement supprimé');
  assert.match(menu, /classe: 'menu-formats', role: 'group', 'aria-label': 'Taille du widget'/);
});

test('éditeur : suggestions de pile, bulle du fond mémorisée, textContent seulement', () => {
  const editeur = sourceEditeur();
  assert.match(editeur, /section\('Suggestions de widgets'/);
  assert.match(editeur, /const CLE_BULLE_FOND = 'portail\.bulle-fond-vue'/);
  assert.match(editeur, /Ajouter des widgets en modes portrait et paysage/);
  assert.ok(!/innerHTML/.test(editeur + lire('web/public/menu-contextuel.js') + lire('web/admin/galerie-widgets.js')));
});

test('feuille de style de la galerie : pas de !important, bouton teinté par variable', () => {
  const css = lire('web/admin/editeur.css');
  const bloc = css.slice(css.indexOf('Galerie de widgets, passe iPadOS du 25 novembre 2026'));
  assert.ok(bloc.length > 200);
  assert.ok(!bloc.includes('!important'));
  assert.match(bloc, /background: var\(--couleur-ajout, #0a68cf\)/);
});
