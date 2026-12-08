// Finitions du Calendrier : filtres retenus, balayage et mentions des sorties publiques. Données fictives.
import assert from 'node:assert/strict';
import test from 'node:test';
import { chargerInterface } from './charger-interface.mjs';

const { lireFiltres, retenirFiltres, sensBalayage, mentionsSortie } = await chargerInterface('calendrier', 'calendrier.js');

test('un calendrier décoché le reste à la réouverture, et un réglage abîmé est ignoré', () => {
  const donnees = new Map();
  const stockage = { getItem: (c) => donnees.get(c) ?? null, setItem: (c, v) => donnees.set(c, v) };
  const filtres = lireFiltres(stockage);
  assert.equal(filtres.size, 4);
  filtres.delete('album');
  retenirFiltres(stockage, filtres);
  assert.deepEqual([...lireFiltres(stockage)], ['serie', 'film', 'demande']);
  for (const abime of ['{', '"album"', '{"album":true}', 'null']) {
    assert.equal(lireFiltres({ getItem: () => abime }).size, 4, abime);
  }
  const refus = { getItem() { throw new Error('refus'); }, setItem() { throw new Error('refus'); } };
  assert.equal(lireFiltres(refus).size, 4);
  assert.doesNotThrow(() => retenirFiltres(refus, new Set()));
  assert.equal(lireFiltres(undefined).size, 4);
});

test('seul un geste nettement horizontal change de période', () => {
  assert.equal(sensBalayage(-80, 10), 1);
  assert.equal(sensBalayage(80, -10), -1);
  assert.equal(sensBalayage(-40, 0), 0);
  assert.equal(sensBalayage(-90, 70), 0);
});

test('une sortie publique n’annonce pas d’état indisponible', () => {
  assert.equal(mentionsSortie({ heure: '18 h' }), '18 h · Sorties publiques');
  assert.equal(mentionsSortie({ heure: '', source: 'radarr', etat: 'manquant' }), 'Toute la journée · Radarr · Manquant');
  assert.equal(mentionsSortie({ heure: '', source: 'sonarr' }), 'Toute la journée · Sonarr · État indisponible');
});
