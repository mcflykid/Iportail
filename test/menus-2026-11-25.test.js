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
  assert.match(couleurDuGroupe('Sonarr'), /^hsl\(\d+ 55% 29%\)$/);
});

test('#948 : le bouton d’ajout garde un contraste de 4,5:1 avec du texte blanc', () => {
  const contraste = (rgb) => 1.05 / (0.05 + rgb.reduce((somme, canal, i) =>
    somme + [.2126, .7152, .0722][i] * (canal <= .04045 ? canal / 12.92 : ((canal + .055) / 1.055) ** 2.4), 0));
  for (const app of ['Plex', 'Kavita', 'Calendrier', 'Horloge', 'Météo', 'Disques', 'Maison', 'Musique', 'Appareils', 'Conteneurs', 'Serveur']) {
    assert.ok(contraste(couleurDuGroupe(app).slice(1).match(/../g).map((hex) => Number.parseInt(hex, 16) / 255)) >= 4.5, app);
  }
  const niveau = Number(couleurDuGroupe('Autre service').match(/ (\d+)%\)$/)[1]) / 100;
  const clair = niveau * 1.55, sombre = niveau * .45;
  assert.ok(contraste([clair, clair, sombre]) >= 4.5, 'la teinte jaune de repli est la plus claire');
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
