// Identité de Maison (étude iportail-7, fiche 9 « Maison · ambre doux ») : accent ambre pour la fenêtre et ses feuilles,
// lisible en clair et en sombre, sur les jetons du socle. Le paquet app porte la fenêtre ; les widgets gardent la feuille commune des lampes.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { lireInterface } from '../server/prive/interfaces-modules.js';

const css = readFileSync(new URL('../modules/maison/portail/maison.css', import.meta.url), 'utf8').replace(/\/\*[\s\S]*?\*\//g, '');
const jetons = readFileSync(new URL('../web/public/jetons.css', import.meta.url), 'utf8').replace(/\/\*[\s\S]*?\*\//g, '');
const luminance = (hex) => [1, 3, 5].map((i) => Number.parseInt(hex.slice(i, i + 2), 16) / 255)
  .map((c) => (c <= .03928 ? c / 12.92 : ((c + .055) / 1.055) ** 2.4)).reduce((t, c, i) => t + c * [.2126, .7152, .0722][i], 0);
const ratio = (a, b) => { const [x, y] = [luminance(a), luminance(b)].sort((m, n) => n - m); return (x + .05) / (y + .05); };
const bloc = (selecteur) => new RegExp(`(?:^|\\n)${selecteur.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')} \\{[^}]*\\}`).exec(css)?.[0] ?? '';
const valeur = (texte, nom) => {
  const definition = new RegExp(`${nom}:\\s*(#[0-9a-f]{6}|var\\((--[\\w-]+)\\))`).exec(texte);
  return definition?.[2] ? new RegExp(`${definition[2]}:\\s*(#[0-9a-f]{6})`).exec(jetons)?.[1] : definition?.[1];
};

test('Maison porte l’ambre doux de son étude, lisible en clair et en sombre', () => {
  const dossier = new URL('../modules/maison/', import.meta.url).pathname;
  const manifeste = JSON.parse(readFileSync(new URL('../modules/maison/manifest.json', import.meta.url), 'utf8'));
  assert.equal(lireInterface(manifeste, dossier).interface.feuille, '/app/modules/maison/maison.css',
    'la feuille est déclarée et servie depuis le paquet propriétaire');
  assert.match(css, /^@import url\('\.\/electricite\.css'\);/);
  assert.doesNotMatch(css, /@import[^;]*\/app\//, 'la feuille paquet ne dépend d’aucune URL globale');
  const clair = bloc('.maison-fenetre'), sombre = bloc('body.sombre .maison-fenetre');
  // Aucun bloc commun aux deux thèmes ne doit redéfinir l’accent (il écraserait l’ambre clair du sombre).
  assert.doesNotMatch(bloc('.maison-fenetre, body.sombre .maison-fenetre'), /--accent:/);
  assert.equal(valeur(clair, '--accent'), '#8b4f1a');
  assert.equal(valeur(sombre, '--accent'), '#ffc48c');
  for (const s of ['#ffffff', '#f2f2f7']) assert.ok(ratio('#8b4f1a', s) >= 4.5, `ambre sur ${s}`);
  for (const s of ['#1c1c1e', '#2c2c2e']) assert.ok(ratio('#ffc48c', s) >= 4.5, `ambre clair sur ${s}`);
  assert.match(clair, /--focus: var\(--accent\)/);
  assert.doesNotMatch(css, /#527dff|--ios-accent-action/i, 'plus de bleu de focus en dur ni d’accent hérité');
  // Feuilles (réglages, activité) : liens et bouton plein ambre, texte lisible sur le bouton, anneau à l’extérieur du bouton.
  const feuilleClair = bloc('.maison-feuille'), feuilleSombre = bloc('body.sombre .maison-feuille');
  for (const [f, fond] of [[feuilleClair, '#ffffff'], [feuilleSombre, '#2c2c32']]) {
    assert.ok(ratio(valeur(f, '--feuille-lien'), fond) >= 4.5, `lien de feuille sur ${fond}`);
    assert.ok(ratio(valeur(f, '--feuille-bouton'), valeur(f, '--feuille-sur-bouton')) >= 4.5, 'bouton de feuille lisible');
  }
  assert.equal(valeur(feuilleClair, '--feuille-bouton'), '#8b4f1a');
  assert.equal(valeur(feuilleSombre, '--feuille-bouton'), '#ffc48c');
  assert.match(css, /\.maison-enregistrer \{[^}]*background: var\(--feuille-bouton\); color: var\(--feuille-sur-bouton\)/);
  // Bouton plein et cases cochées (remplies d’ambre) : l’anneau se trace à l’extérieur, sinon il se confond avec l’ambre.
  assert.match(css, /\.maison-feuille :is\(\.maison-enregistrer, input\[type=checkbox\]\):focus-visible \{[^}]*outline-offset: 2px/);
  // Jetons du socle pour la fenêtre.
  const fenetre = bloc('.maison-fenetre');
  assert.match(fenetre, /border-radius: var\(--rayon-fenetre\)/);
  assert.match(fenetre, /box-shadow: var\(--ombre-flottante\)/);
  assert.match(css, /\.maison-fenetre::backdrop \{ background: var\(--voile\);/);
  assert.match(css, /\.maison-entete \{[^}]*min-height: var\(--entete-app\)/);
  // Aucune autre règle (téléphone compris) ne redonne une autre hauteur à la barre d’app.
  assert.deepEqual([...css.matchAll(/\.maison-entete \{([^}]*)\}/g)].map((m) => /min-height:\s*([^;]+)/.exec(m[1])?.[1]).filter(Boolean), ['var(--entete-app)']);
});
