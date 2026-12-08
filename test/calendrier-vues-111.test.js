import { chargerInterface } from './charger-interface.mjs';
import assert from 'node:assert/strict';
import test from 'node:test';
import { readFile } from 'node:fs/promises';

const calendrier = await chargerInterface('calendrier', 'calendrier.js');
const { heurePlanning } = calendrier;

test('les heures publiques typographiques et privées HH:mm sont comprises par le planning', () => {
  assert.deepEqual(heurePlanning('13 h'), { heure: 13, minute: 0 });
  assert.deepEqual(heurePlanning('13 h 30'), { heure: 13, minute: 30 });
  assert.deepEqual(heurePlanning('13:30'), { heure: 13, minute: 30 });
  assert.deepEqual(heurePlanning('00:00'), { heure: 0, minute: 0 });
  assert.equal(heurePlanning(''), null);
  assert.equal(heurePlanning('25 h'), null);
});

test('les flèches du calendrier avancent selon la vue et respectent les fins de mois', () => {
  const avancer = calendrier.decalerPeriodeCalendrier;
  assert.equal(avancer('2024-02-29', 'Jour', 1), '2024-03-01');
  assert.equal(avancer('2024-02-29', 'Semaine', -1), '2024-02-22');
  assert.equal(avancer('2024-03-31', 'Mois', -1), '2024-02-29');
  assert.equal(avancer('2024-02-29', 'Année', 1), '2025-02-28');
});

test('la recherche combine les mots du titre et du détail sans tenir compte des accents', () => {
  const cible = { titre: 'Été à Paris', detail: 'Épisode spécial' };
  const autre = { titre: 'Printemps à Paris' };
  assert.deepEqual(calendrier.chercherSortiesCalendrier([cible, autre], '  SPECIAL   ete '), [cible]);
  assert.deepEqual(calendrier.chercherSortiesCalendrier([cible, autre], 'Paris'), [cible, autre]);
  assert.deepEqual(calendrier.chercherSortiesCalendrier([cible, autre], '   '), []);
});

test('la vue mensuelle de six semaines tient dans la fenêtre et garde le jour courant visible', async () => {
  const css = await readFile(new URL('../web/public/style.css', import.meta.url), 'utf8');
  const js = await readFile(new URL('../modules/calendrier/portail/calendrier.js', import.meta.url), 'utf8');
  assert.match(css, /\.cal-fenetre \.cal-corps\s*\{[^}]*display:\s*flex;[^}]*min-height:\s*0;[^}]*overflow:\s*hidden;/s);
  assert.match(css, /\.cal-fenetre \.cal-principale\s*\{[^}]*width:\s*100%;[^}]*min-width:\s*0;/s);
  assert.match(css, /\.cal-zone > \.cal-grille:not\(\.cal-semaine\)\s*\{[^}]*grid-template-rows:\s*28px repeat\(6, minmax\(0, 1fr\)\)/s);
  assert.match(css, /\.cal-jour\[aria-current="date"\] > \.cal-numero\s*\{[^}]*background:\s*var\(--cal-rouge\)/s);
  assert.match(css, /\.cal-annee\s*\{[^}]*grid-template-columns:\s*repeat\(4, minmax\(0, 1fr\)\)/s);
  // Les 24 heures se partagent la hauteur ; une heure chargée grandit au lieu de recouvrir la suivante.
  assert.match(css, /\.cal-planning-grille\s*\{[^}]*repeat\(24, minmax\(min-content, 1fr\)\)/s);
  assert.match(js, /tabindex:\s*cle === jourActif \? 0 : -1/);
  assert.match(js, /'aria-current':\s*cle === aujourdHui \? 'date' : null/);
  const { jours } = calendrier.calendrierMois('2026-11-01');
  assert.equal(jours.length, 42);
  assert.ok(jours.includes('2026-11-28'));
});
