// Résumé en tête de l’écran Maison : états écrits, chargement, échec et vide.
import test from 'node:test';
import assert from 'node:assert/strict';
import { resumeAccueil } from '../modules/maison/portail/maison-accueil-modele.js';

// 1er décembre 2026, 19 h à Paris.
const MAINTENANT = Date.parse('2026-12-01T18:00:00Z');
const puces = (donnees = {}) => Object.fromEntries(resumeAccueil({ maintenant: MAINTENANT, ...donnees }).map((p) => [p.id, p]));

test('le résumé garde ses quatre puces, avec chargement puis échec', () => {
  assert.deepEqual(resumeAccueil({ maintenant: MAINTENANT }).map((p) => p.id), ['lumieres', 'injoignables', 'energie', 'activite']);
  const chargement = puces();
  for (const id of ['lumieres', 'energie', 'activite']) assert.equal(chargement[id].etat, 'Chargement…', id);
  const echec = puces({ lampes: null, enedis: null, evenements: null });
  assert.equal(echec.lumieres.etat, 'Indisponibles');
  assert.equal(echec.energie.etat, 'Relevé indisponible');
  assert.equal(echec.activite.etat, 'Indisponible');
  assert.equal(echec.injoignables.masquee, true);
});

test('les lampes injoignables sont nommées et la puce disparaît quand tout répond', () => {
  const p = puces({ lampes: [{ etat: 'on' }, { etat: 'indisponible', nom: 'Douche' }, { etat: 'indisponible', nom: 'Couloir' }] });
  assert.equal(p.lumieres.etat, '1 allumée');
  assert.deepEqual([p.injoignables.titre, p.injoignables.etat, p.injoignables.masquee], ['2 injoignables', 'Douche, Couloir', false]);
  assert.equal(puces({ lampes: [{ etat: 'off' }] }).injoignables.masquee, true);
});

test('des lumières injoignables empêchent de confirmer que tout est éteint', () => {
  assert.equal(puces({ lampes: [{ etat: 'off' }] }).lumieres.etat, 'Toutes éteintes');
  assert.equal(puces({ lampes: [{ etat: 'off' }, { etat: 'indisponible' }] }).lumieres.etat, 'Aucune allumée connue');
  assert.equal(puces({ lampes: [] }).lumieres.etat, 'Aucune lumière');
});

test('l’électricité montre le dernier relevé Linky avec sa date', () => {
  const jours = [{ date: '2026-11-29', wh: 12_400 }, { date: '2026-11-30', wh: 13_135 }];
  assert.equal(puces({ enedis: { jours } }).energie.etat, 'Hier · 13,1 kWh');
  // Le jour est nommé, jamais réduit à un nombre : « dim. 29 nov. ».
  assert.equal(puces({ enedis: { jours: jours.slice(0, 1) } }).energie.etat, 'dim. 29 nov. · 12,4 kWh');
  const ancien = [{ date: '2026-11-25', wh: 9_000 }];
  assert.match(puces({ enedis: { jours: ancien } }).energie.etat, /^mer\. 25 nov\. · /);
  assert.equal(puces({ enedis: { jours, demo: true } }).energie.etat, 'Démo · Hier · 13,1 kWh');
  assert.equal(puces({ enedis: { jours, alerte: 'indisponible' } }).energie.alerte, true);
  assert.equal(puces({ enedis: { jours: [] } }).energie.etat, 'Aucun relevé');
});

test('l’activité compte les événements du jour à Paris', () => {
  const evenements = [{ quand: '2026-12-01T10:00:00Z' }, { quand: '2026-11-30T23:30:00Z' }, { quand: '2026-11-30T10:00:00Z' }, { quand: 'x' }];
  assert.equal(puces({ evenements }).activite.etat, '2 aujourd’hui');
  assert.equal(puces({ evenements: [] }).activite.etat, 'Rien aujourd’hui');
});
