import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';

const lire = (chemin) => readFile(new URL(chemin, import.meta.url), 'utf8');
const [visiteur, style, admin, accessibilite] = await Promise.all([
  lire('../web/public/reglages-visiteur.js'), lire('../web/public/style.css'),
  lire('../web/admin/fenetre-reglages.css'), lire('../web/public/accessibilite.js')]);

test('Réglages visiteur : les quatre sections existantes restent dans la liste à groupes', () => {
  for (const id of ['general', 'accessibilite', 'apparence', 'multitache']) assert.match(visiteur, new RegExp(`\\['${id}', '[^']+'\\]`));
  assert.match(visiteur, /groupesNavigation\.map\(\(lignes\) => groupeLignes\(null, lignes\)\)/);
  // Les pages Informations, Mentions et Crédits restent atteignables par leurs liens.
  assert.match(visiteur, /lien\('informations'\)/);
  assert.match(visiteur, /lien\('mentions'\), lien\('credits'\)/);
});

test('Réglages visiteur : les choix uniques gardent des boutons radio natifs, groupés et nommés', () => {
  assert.match(visiteur, /role: 'radiogroup', 'aria-labelledby': idTitre/);
  for (const nom of ['zoom-ecran-visiteur', 'ouverture-visiteur', 'theme-visiteur']) assert.match(visiteur, new RegExp(`name: '${nom}'`));
  assert.match(style, /\.visiteur-lien input\[type="radio"\] \{ appearance: none/);
});

test('Réglages visiteur : le retour nomme la page précédente et rend le focus à la ligne quittée', () => {
  assert.match(visiteur, /retour\.setAttribute\('aria-label', `Retour à \$\{parent\}`\)/);
  assert.match(visiteur, /querySelector\(`\[data-destination="\$\{precedente\}"\]`\)\?\.focus\(\)/);
});

test('Réglages : la pile à retour dépend de la largeur de la fenêtre, jamais de celle de l’écran', () => {
  // Une fenêtre iPad redimensionnée garde sa page ouverte : le bouton Retour apparaît avec la colonne unique, pas avec la largeur écran.
  const requete = /@container visiteur \(max-width: 760px\) \{([\s\S]*?)\n\}/.exec(style)?.[1] ?? '';
  assert.match(requete, /\.visiteur-retour:not\(\[hidden\]\) \{ display: inline-flex; \}/);
  const ecran = /@media \(max-width: 650px\) \{([\s\S]*?)\n\}/.exec(style)?.[1] ?? '';
  assert.doesNotMatch(ecran, /visiteur-retour/);
  assert.match(admin, /@container reglages \(max-width: 760px\) \{[^@]*ios-liste-col \.ios-liste \{ background: var\(--reg-carte\)/);
});

test('Réglages : les cibles tactiles tiennent compte de la réduction de la page', () => {
  assert.match(accessibilite, /setProperty\('--zoom-page'/);
  assert.match(style, /--cible-tactile: calc\(44\.25px \/ var\(--zoom-page, 1\)\)/);
  assert.match(style, /\.visiteur-lien \{ min-height: max\(var\(--cible-tactile, 44px\)/);
});
