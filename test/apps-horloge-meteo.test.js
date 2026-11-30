import test from 'node:test';
import assert from 'node:assert/strict';
import { fuseauxHorloge } from '../modules/horloge/portail/horloge-modele.js';
import { libelleMeteo, cielMeteo } from '../modules/meteo/portail/meteo-modele.js';

test('Horloge place le fuseau configuré en premier sans répéter les villes mondiales', () => {
  assert.deepEqual(fuseauxHorloge('Europe/Paris', ['Europe/Paris', 'America/New_York', 'Asia/Tokyo']),
    ['Europe/Paris', 'America/New_York', 'Asia/Tokyo']);
  assert.deepEqual(fuseauxHorloge('Europe/London', ['Europe/Paris', 'America/New_York', 'Asia/Tokyo']),
    ['Europe/London', 'Europe/Paris', 'America/New_York', 'Asia/Tokyo']);
});

test('Météo nomme les principaux codes et leur ciel jour ou nuit', () => {
  assert.equal(libelleMeteo(0), 'Dégagé');
  assert.equal(libelleMeteo(61), 'Pluie');
  assert.equal(libelleMeteo(95), 'Orage');
  assert.equal(cielMeteo(0, true), 'jour');
  assert.equal(cielMeteo(0, false), 'nuit');
  assert.equal(cielMeteo(61, true), 'pluie');
  assert.equal(cielMeteo(71, true), 'neige');
});
