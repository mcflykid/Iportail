import { test } from 'node:test';
import assert from 'node:assert/strict';
import { lireActivitePlex } from '../web/public/activite-accueil.js';
import { scenarios } from './exemples/activite-accueil/scenarios.mjs';

test('le pilote distingue la lecture, la pause, la fin et les données absentes', () => {
  for (const nom of ['lecture', 'pause']) {
    const [lecture] = scenarios[nom].lectures;
    assert.deepEqual(lireActivitePlex(scenarios[nom]), {
      titre: lecture.titre, etat: scenarios[nom].annonce, progression: 42, restant: 51,
    });
  }
  for (const donnees of [null, {}, scenarios.absence, scenarios.fin, { ...scenarios.lecture, demo: true }]) {
    assert.equal(lireActivitePlex(donnees), null);
  }
  assert.deepEqual(lireActivitePlex({ lectures: [null, { titre: 'Test', etat: 'lecture', progression: 120, restant: -1 }] }),
    { titre: 'Test', etat: 'En cours de lecture', progression: null, restant: null });
});
