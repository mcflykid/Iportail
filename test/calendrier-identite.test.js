// Identité du Calendrier (étude iportail-7, fiche 4 « Calendrier · rouge date ») : un seul rouge pour la date du jour, l’accent et
// le focus, lisible en clair et en sombre ; la pastille du jour garde un chiffre lisible sur ce rouge.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';

const css = readFileSync(new URL('../web/public/style.css', import.meta.url), 'utf8').replace(/\/\*[\s\S]*?\*\//g, '');
const luminance = (hex) => [1, 3, 5].map((i) => Number.parseInt(hex.slice(i, i + 2), 16) / 255)
  .map((c) => (c <= .03928 ? c / 12.92 : ((c + .055) / 1.055) ** 2.4)).reduce((t, c, i) => t + c * [.2126, .7152, .0722][i], 0);
const ratio = (a, b) => { const [x, y] = [luminance(a), luminance(b)].sort((m, n) => n - m); return (x + .05) / (y + .05); };
// Le dernier bloc l’emporte dans la cascade : c’est lui qui fait foi.
const dernier = (selecteur) => [...css.matchAll(new RegExp(`(?:^|\\n)${selecteur.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')} \\{[^}]*\\}`, 'g'))].at(-1)?.[0] ?? '';
const valeur = (texte, nom) => new RegExp(`${nom}:\\s*(#[0-9a-f]{6})`).exec(texte)?.[1];

test('le Calendrier porte le rouge date de son étude, lisible en clair et en sombre', () => {
  const clair = dernier(':is(.cal-fenetre, .cal-detail), .sombre :is(.cal-fenetre, .cal-detail)');
  const sombre = dernier('.sombre :is(.cal-fenetre, .cal-detail)');
  assert.equal(valeur(clair, '--cal-rouge'), '#a6383b');
  assert.equal(valeur(sombre, '--cal-rouge'), '#ffadb0');
  for (const fond of ['--cal-fond', '--cal-lateral']) {
    assert.ok(ratio('#a6383b', valeur(clair, fond)) >= 4.5, `rouge sur ${fond} en clair`);
    assert.ok(ratio('#ffadb0', valeur(sombre, fond)) >= 4.5, `rouge sur ${fond} en sombre`);
  }
  // Pastille du jour : chiffre lisible sur le rouge, dans les deux thèmes (le blanc sur #f07889 donnait 2,6:1).
  assert.ok(ratio(valeur(clair, '--cal-rouge'), valeur(clair, '--cal-sur-rouge')) >= 4.5, 'pastille lisible en clair');
  assert.ok(ratio(valeur(sombre, '--cal-rouge'), valeur(sombre, '--cal-sur-rouge')) >= 4.5, 'pastille lisible en sombre');
  assert.match(css, /\.cal-jour\[aria-current="date"\] > \.cal-numero \{ color: var\(--cal-sur-rouge\); background: var\(--cal-rouge\)/);
  assert.match(css, /\.cal-planning-jour\[aria-current="date"\] strong \{ color: var\(--cal-sur-rouge\); background: var\(--cal-rouge\)/);
  // Accent et focus suivent le rouge date.
  assert.match(clair, /--accent: var\(--cal-rouge\)/);
  assert.match(clair, /--cal-focus: var\(--cal-rouge\)/);
  // La couche partagée lit --focus (outline-color et --cal-focus) : il doit aussi suivre le rouge date.
  assert.match(clair, /--focus: var\(--cal-rouge\)/);
  // Cases cochées (remplies de rouge date) : l’anneau de focus se trace à l’extérieur, sinon il se confond avec le remplissage.
  assert.match(css, /:is\(\.cal-fenetre, \.cal-detail\) input\[type=checkbox\]:focus-visible \{[^}]*outline-offset: 2px/);
});
