import test from 'node:test';
import assert from 'node:assert/strict';
import { libelleMeteo, cielMeteo } from '../modules/meteo/portail/meteo-modele.js';

test('Météo nomme les principaux codes et leur ciel jour ou nuit', () => {
  assert.equal(libelleMeteo(0), 'Dégagé');
  assert.equal(libelleMeteo(61), 'Pluie');
  assert.equal(libelleMeteo(95), 'Orage');
  assert.equal(cielMeteo(0, true), 'jour');
  assert.equal(cielMeteo(0, false), 'nuit');
  assert.equal(cielMeteo(61, true), 'pluie');
  assert.equal(cielMeteo(71, true), 'neige');
});

test('Horloge calcule décalages et jours près de minuit et du changement d’heure', async () => {
  const m = await import('../modules/horloge/portail/horloge-modele.js');
  // 23:30 UTC le 30 novembre : Paris (+1) est déjà demain, New York (−5) encore aujourd'hui.
  const t = new Date('2026-11-30T23:30:00Z');
  assert.equal(m.decalageMinutes(t, 'Asia/Tokyo', 'Europe/Paris'), 480);
  assert.equal(m.decalageMinutes(t, 'America/New_York', 'Europe/Paris'), -360);
  assert.equal(m.ecartJours(t, 'Asia/Tokyo', 'America/New_York'), 1);
  assert.equal(m.ecartJours(t, 'America/New_York', 'Asia/Tokyo'), -1);
  assert.equal(m.ecartJours(t, 'Europe/Paris', 'Europe/Paris'), 0);
  // Changement d'heure : Paris passe à l'heure d'été le 29 mars 2026, New York l'a fait le 8 mars.
  assert.equal(m.decalageMinutes(new Date('2026-03-20T12:00:00Z'), 'Europe/Paris', 'America/New_York'), 300);
  assert.equal(m.decalageMinutes(new Date('2026-04-02T12:00:00Z'), 'Europe/Paris', 'America/New_York'), 360);
  assert.equal(m.decalageMinutes(new Date('2026-04-02T12:00:00Z'), 'Asia/Kolkata', 'Europe/Paris'), 210);
  assert.equal(m.libelleDecalage(-330), '−5 h 30');
  assert.equal(m.libelleDecalage(480), '+8 h');
  assert.equal(m.libelleDecalage(0), 'Même heure');
});

test('Horloge n’accepte que des fuseaux connus et bornés pour les villes choisies', async () => {
  const m = await import('../modules/horloge/portail/horloge-modele.js');
  const valide = (f) => f.startsWith('Europe/');
  assert.deepEqual(m.lireVilles('["Europe/Rome","<b>","Europe/Rome",3]', valide, []), ['Europe/Rome']);
  assert.deepEqual(m.lireVilles('{abîmé', valide, ['Europe/Oslo']), ['Europe/Oslo']);
  assert.deepEqual(m.lireVilles('[]', valide, ['Europe/Oslo']), [], 'une liste vidée reste vide');
  assert.equal(m.lireVilles(JSON.stringify(Array.from({ length: 40 }, (_, i) => 'Europe/' + i)), valide, []).length, 11);
});

test('un fuseau est accepté sur ce que le moteur sait afficher', async () => {
  const { fuseauAffichable } = await import('../modules/horloge/portail/horloge-modele.js');
  assert.ok(fuseauAffichable('Asia/Kolkata') && fuseauAffichable('America/Argentina/Salta'));
  for (const f of ['Mars/Olympus', '<b>/x', 'UTC', '']) assert.equal(fuseauAffichable(f), false, f);
});

test('chronomètre et minuteur suivent les instants, pas le nombre de battements', async () => {
  const m = await import('../modules/horloge/portail/horloge-modele.js');
  let t = 1000;
  const chrono = m.creerChrono(() => t);
  chrono.basculer(); t += 2500; chrono.tour(); t += 500; chrono.basculer(); t += 9000;
  assert.equal(chrono.ecoule(), 3000);
  assert.deepEqual(chrono.tours(), [2500]);
  chrono.tour();
  assert.equal(chrono.ecoule(), 0);
  chrono.basculer();
  for (let i = 0; i < 120; i++) { t += 1000; chrono.tour(); }
  assert.equal(chrono.tours().length, 99);
  assert.equal(chrono.tours().at(-1), 1000, 'au-delà de 99 tours, la durée reste celle du dernier');
  const minuteur = m.creerMinuteur(() => t);
  minuteur.choisir(60_000); minuteur.basculer(); t += 20_000; minuteur.basculer(); t += 99_000;
  assert.equal(minuteur.restant(), 40_000, 'la pause arrête le décompte');
  assert.equal(minuteur.expirer(), false);
  minuteur.basculer(); t += 40_001;
  assert.equal(minuteur.expirer(), true);
  assert.equal(minuteur.expirer(), false, 'une seule sonnerie');
  assert.equal(m.formaterDuree(300_000), '05:00');
  assert.equal(m.formaterDuree(3_723_000), '1:02:03');
  assert.equal(m.formaterDuree(61_239, true), '01:01,23');
});
