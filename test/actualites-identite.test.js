// Identité d’Actualités (étude iportail-7, fiche 1 « Actualités · framboise ») : accent framboise lisible en clair et en sombre,
// titre de presse en police générique, fenêtre sur les jetons du socle.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';

// Le style vit dans la feuille de l’app ; ses valeurs propres sont des jetons --actualites-* de jetons.css (fiche #889).
const lire = (chemin) => readFileSync(new URL(chemin, import.meta.url), 'utf8').replace(/\/\*[\s\S]*?\*\//g, '');
const jetons = lire('../web/public/jetons.css');
const css = lire('../modules/actualites/portail/actualites.css')
  .replace(/var\((--actualites-[\w-]+)\)/g, (tout, nom) => new RegExp(`${nom}:\\s*([^;]+);`).exec(jetons)?.[1] ?? tout);
const luminance = (hex) => [1, 3, 5].map((i) => Number.parseInt(hex.slice(i, i + 2), 16) / 255)
  .map((c) => (c <= .03928 ? c / 12.92 : ((c + .055) / 1.055) ** 2.4)).reduce((t, c, i) => t + c * [.2126, .7152, .0722][i], 0);
const ratio = (a, b) => { const [x, y] = [luminance(a), luminance(b)].sort((m, n) => n - m); return (x + .05) / (y + .05); };
const bloc = (selecteur) => new RegExp(`(?:^|\\n)${selecteur.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')} \\{[^}]*\\}`).exec(css)?.[0] ?? '';
const valeur = (texte, nom) => new RegExp(`${nom}:\\s*(#[0-9a-f]{6})`).exec(texte)?.[1];

test('Actualités porte le framboise de son étude, lisible en clair et en sombre', () => {
  const clair = bloc('.actualites-fenetre'), sombre = bloc('.sombre .actualites-fenetre');
  assert.equal(valeur(clair, '--accent'), '#98334f');
  assert.equal(valeur(sombre, '--accent'), '#ffa8bf');
  for (const s of ['#ffffff', '#f2f2f7']) assert.ok(ratio('#98334f', s) >= 4.5, `framboise sur ${s}`);
  for (const s of ['#1c1c1e', '#2c2c2e']) assert.ok(ratio('#ffa8bf', s) >= 4.5, `framboise clair sur ${s}`);
  assert.match(clair, /--focus: var\(--accent\)/);
  assert.match(clair, /--actu-rose: var\(--accent\)/, 'le repère des articles suit l’accent');
  assert.match(clair, /--selection: color-mix\(in srgb, var\(--accent\) 16%, transparent\)/, 'la rubrique choisie se teinte de framboise, pas du bleu du socle');
  assert.doesNotMatch(sombre, /--actu-rose: #/, 'plus de rose système en sombre');
  // Jetons du socle pour la fenêtre ; titre de presse en police générique (aucune police propriétaire).
  assert.match(clair, /border-radius: var\(--rayon-fenetre\)/);
  assert.match(clair, /box-shadow: var\(--ombre-flottante\)/);
  assert.match(css, /\.actualites-fenetre::backdrop \{ background: var\(--voile\); \}/);
  assert.match(css, /\.actualites-une strong \{[^}]*Georgia, serif/);
});
