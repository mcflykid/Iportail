// Identité de Fichiers (étude iportail-7, fiche 5 « Fichiers · bleu ») : un accent bleu propre, lisible en clair et en sombre,
// sur les jetons du socle ; plus de bleu système écrit en dur ni d’accent hérité du socle.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';

const css = readFileSync(new URL('../modules/fichiers/portail/fichiers.css', import.meta.url), 'utf8').replace(/\/\*[\s\S]*?\*\//g, '');
const luminance = (hex) => [1, 3, 5].map((i) => Number.parseInt(hex.slice(i, i + 2), 16) / 255)
  .map((c) => (c <= .03928 ? c / 12.92 : ((c + .055) / 1.055) ** 2.4)).reduce((t, c, i) => t + c * [.2126, .7152, .0722][i], 0);
const ratio = (a, b) => { const [x, y] = [luminance(a), luminance(b)].sort((m, n) => n - m); return (x + .05) / (y + .05); };
const valeur = (bloc, nom) => new RegExp(`${nom}:\\s*(#[0-9a-f]{6})`).exec(bloc)?.[1];

test('Fichiers porte le bleu de son étude, lisible en clair et en sombre', () => {
  const clair = /:is\(\.fichiers-fenetre, \.fi-feuilles\) \{[^}]*\}/.exec(css)[0];
  const sombre = /body\.sombre :is\(\.fichiers-fenetre, \.fi-feuilles\) \{[^}]*\}/.exec(css)[0];
  assert.equal(valeur(clair, '--fi-accent'), '#225b91');
  assert.equal(valeur(sombre, '--fi-accent'), '#9fcaff');
  for (const s of ['#ffffff', '#f2f2f7']) assert.ok(ratio('#225b91', s) >= 4.5, `bleu sur ${s}`);
  for (const s of ['#1c1c1e', '#2c2c2e']) assert.ok(ratio('#9fcaff', s) >= 4.5, `bleu clair sur ${s}`);
  for (const bloc of [clair, sombre]) assert.ok(ratio(valeur(bloc, '--fi-action'), valeur(bloc, '--fi-sur-action')) >= 4.5, 'bouton plein lisible');
  assert.match(clair, /--focus: var\(--fi-accent\)/);
  assert.match(css, /\.fi-valider \{[^}]*background: var\(--fi-action\); color: var\(--fi-sur-action\)/);
  // Les couleurs d’étiquette des dossiers (.c-bleu…) sont un choix de l’utilisateur, pas l’accent de l’app.
  assert.doesNotMatch(css, /#0a84ff|--ios-accent-action/i, 'plus de bleu système ni d’accent hérité');
  // Tout texte ou pictogramme posé sur l’action pleine prend --fi-sur-action (le blanc serait illisible sur #9fcaff en sombre).
  const surAction = [...css.matchAll(/([^{}]+)\{([^}]*background: var\(--fi-action\)[^}]*)\}/g)];
  assert.ok(surAction.length >= 4, 'règles d’action pleine trouvées');
  for (const [, selecteur, corps] of surAction) assert.doesNotMatch(corps, /color:\s*(white|#fff\b|#ffffff)/i, `texte blanc sur l’action : ${selecteur.trim()}`);
  assert.match(css, /\.selectionne \.fi-coche::after \{[^}]*border: solid var\(--fi-sur-action\)/, 'coche de sélection lisible');
  // Confirmations rouges (Supprimer, Abandonner) : texte blanc, jamais la couleur prévue pour le bleu.
  assert.match(css, /\.fi-boite \.fi-valider\.danger \{[^}]*color: #fff/, 'texte blanc sur le rouge des boîtes');
  // Au focus clavier, « Terminé » et la validation du renommage gardent leur fond plein, anneau à l’extérieur.
  assert.match(css, /\.fichiers-fenetre \.fi-commandes \.fi-termine:focus-visible, \.fichiers-fenetre \.fi-renommage button:focus-visible \{[^}]*background: var\(--fi-action\); color: var\(--fi-sur-action\); outline-offset: 2px/);
  // Toutes les validations pleines (fenêtre et feuilles : « Créer le lien », « Enregistrer »…) : anneau de focus à l’extérieur,
  // sinon il se confond avec le fond de même couleur.
  assert.match(css, /:is\(\.fichiers-fenetre, \.fi-feuilles\) \.fi-valider:focus-visible \{[^}]*outline-offset: 2px/);
  assert.match(css, /\.fichiers-fenetre \{[^}]*font-family: var\(--police\)/);
  assert.match(css, /\.fichiers-fenetre \{[^}]*border-radius: var\(--rayon-fenetre\)/);
});
