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

test('l’appui long sur le fond entre directement en mode modification (plus de menu à deux entrées)', () => {
  const main = lire('web/public/main.js'), menu = lire('web/public/menu-contextuel.js');
  assert.ok(!main.includes("texte: 'Modifier le fond d’écran'"), 'le menu intermédiaire ne doit plus exister');
  assert.match(main, /if \(n\.classList\.contains\('page'\)\) return \[\];/);
  // Le clic droit et la touche Menu suivent le même chemin que l’appui long.
  assert.equal(menu.match(/n\.classList\.contains\('page'\) && typeof surFond === 'function'\) \{ surFond\(\)/g).length, 2);
});

test('le menu widget affiche une rangée de pictogrammes de taille native (plus d’observateur sur le DOM)', () => {
  const editeur = lire('web/admin/editeur.js'), menu = lire('web/public/menu-contextuel.js');
  assert.ok(!editeur.includes('presenterTaillesContextuelles'), 'ancien contournement supprimé');
  assert.match(menu, /classe: 'menu-formats', role: 'group', 'aria-label': 'Taille du widget'/);
});

test('éditeur : suggestions de pile, bulle du fond mémorisée, textContent seulement', () => {
  const editeur = lire('web/admin/editeur.js');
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
