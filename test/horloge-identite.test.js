// Identité d’Horloge calquée sur iPadOS : cadrans, accent orange.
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

test('l’accent orange d’Horloge reste lisible en clair et en sombre', () => {
  const accent = (selecteur) => new RegExp(selecteur + ' \\{[^}]*--accent:\\s*(#[0-9a-f]{6})').exec(css)?.[1];
  const clair = accent('\n\\.app-source-fenetre\\[data-app-horloge\\]');
  const sombre = accent('body\\.sombre \\.app-source-fenetre\\[data-app-horloge\\]');
  for (const s of ['#ffffff', '#f2f2f7']) assert.ok(ratio(clair, s) >= 4.5, `orange sur ${s}`);
  for (const s of ['#1c1c1e', '#2c2c2e']) assert.ok(ratio(sombre, s) >= 4.5, `orange clair sur ${s}`);
});
