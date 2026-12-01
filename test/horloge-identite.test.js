// Identité d’Horloge (étude iportail-7, fiche 7 « ambre sur graphite ») : grand cadran pour l’heure locale, accent ambre.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { anglesAiguilles } from '../modules/horloge/portail/horloge-modele.js';

const css = readFileSync(new URL('../modules/horloge/portail/horloge.css', import.meta.url), 'utf8').replace(/\/\*[\s\S]*?\*\//g, '');
const luminance = (hex) => [1, 3, 5].map((i) => Number.parseInt(hex.slice(i, i + 2), 16) / 255)
  .map((c) => (c <= .03928 ? c / 12.92 : ((c + .055) / 1.055) ** 2.4)).reduce((t, c, i) => t + c * [.2126, .7152, .0722][i], 0);
const ratio = (a, b) => { const [x, y] = [luminance(a), luminance(b)].sort((m, n) => n - m); return (x + .05) / (y + .05); };

test('les aiguilles du cadran suivent l’heure murale du fuseau', () => {
  const instant = new Date('2026-12-01T09:08:30Z');   // 10 h 08 min 30 s à Paris, 4 h 08 min 30 s à New York
  assert.deepEqual(anglesAiguilles(instant, 'Europe/Paris'), { heures: 304.25, minutes: 51, secondes: 180 });
  assert.deepEqual(anglesAiguilles(instant, 'America/New_York'), { heures: 124.25, minutes: 51, secondes: 180 });
  assert.deepEqual(anglesAiguilles(new Date('2026-12-01T23:00:00Z'), 'Europe/Paris'), { heures: 0, minutes: 0, secondes: 0 }, 'minuit');
  assert.equal(anglesAiguilles(new Date(Number.NaN), 'Europe/Paris'), null, 'date invalide');
});

test('Horloge porte l’ambre de son étude, lisible en clair et en sombre', () => {
  const clair = /\.app-source-fenetre\[data-app-horloge\] \{[^}]*\}/.exec(css)[0];
  const sombre = /body\.sombre \.app-source-fenetre\[data-app-horloge\] \{[^}]*\}/.exec(css)[0];
  const accent = (bloc) => /--accent:\s*(#[0-9a-f]{6})/.exec(bloc)?.[1];
  assert.equal(accent(clair), '#85511a');
  assert.equal(accent(sombre), '#ffca88');
  for (const s of ['#ffffff', '#f2f2f7']) assert.ok(ratio('#85511a', s) >= 4.5, `ambre sur ${s}`);
  for (const s of ['#1c1c1e', '#2c2c2e']) assert.ok(ratio('#ffca88', s) >= 4.5, `ambre clair sur ${s}`);
  // Pastille « Heure locale » : texte du fond de fenêtre sur l’ambre.
  assert.ok(ratio('#f2f2f7', '#85511a') >= 4.5 && ratio('#1c1c1e', '#ffca88') >= 4.5, 'pastille lisible');
  assert.match(clair, /--focus: var\(--accent\)/);
  assert.match(css, /\.horloge-cadran/, 'cadran stylé');
});
