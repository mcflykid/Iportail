// Finitions relevées en recette : contrôles natifs, focus des fenêtres et agenda du calendrier.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { cielHoraire, faitJour } from '../modules/meteo/portail/meteo-heures.js';
import { chargerInterface } from './charger-interface.mjs';

const { joursAgenda } = await chargerInterface('calendrier', 'calendrier.js');

const lire = (chemin) => readFileSync(new URL('../' + chemin, import.meta.url), 'utf8');

test('les contrôles natifs partagent une feuille chargée par le portail et l’administration', () => {
  for (const page of ['web/public/index.html', 'web/admin/index.html']) assert.match(lire(page), /\/app\/controles\.css/);
});

test('le cadre sombre du fond d’écran ne s’applique ni aux champs ni à Réglages', () => {
  const regle = lire('web/public/style.css').match(/focus-visible:where\(:not\(([^)]*)\)\),\nbody \.trait-accueil/)?.[1];
  for (const cible of ['input', 'textarea', 'select', '.ios-fenetre *']) assert.ok(regle?.split(', ').includes(cible), cible);
});

test('l’agenda du mois en cours commence aujourd’hui, les autres mois restent entiers', () => {
  const jours = ['2026-12-12', '2026-12-02', '2026-12-08', '2027-01-03'];
  const decembre = { mois: '2026-12-01', fin: '2027-01-01' };
  assert.deepEqual(joursAgenda(jours, decembre, '2026-12-08'), ['2026-12-08', '2026-12-12']);
  assert.deepEqual(joursAgenda(jours, decembre, '2026-11-20'), ['2026-12-02', '2026-12-08', '2026-12-12']);
});

test('la météo horaire suit le temps actuel puis le lever et le coucher du soleil', () => {
  const m = { code: 0, jour: true, details: { lever: '07:45', coucher: '16:55' } };
  assert.deepEqual(cielHoraire(m, { h: 13, code: 3 }, 0), [0, true]);
  assert.deepEqual(cielHoraire(m, { h: 7, code: 0 }, 1), [0, false]);
  assert.deepEqual(cielHoraire(m, { h: 8, code: 0 }, 2), [0, true]);
  assert.deepEqual(cielHoraire(m, { h: 17, code: 0 }, 3), [0, false]);
  assert.equal(faitJour(12, undefined, undefined), true);
});

test('la fiche d’un jeu Xbox garde le total, les succès et la date quand ils sont fournis', async () => {
  const { lireProfil } = await import('../modules/xbox/portail/xbox-modele.js');
  const [jeu] = lireProfil({ valeurs: [{ libelle: 'Jeux récents',
    valeur: [{ titre: 'Circuit nocturne', score: 440, total: 1000, succes: 12, date: '2026-11-29T20:10:00Z' }] }] }).jeux;
  assert.deepEqual([jeu.total, jeu.succes, jeu.date], [1000, 12, '2026-11-29T20:10:00.000Z']);
});
