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
  // Frise : 24 cases, une seule heure actuelle, décalée selon le fuseau.
  const f = m.frise(new Date('2026-11-30T12:00:00Z'), 'Asia/Tokyo', 'Europe/Paris');
  assert.equal(f.length, 24);
  assert.equal(f.filter((c) => c.actuelle).length, 1);
  assert.equal(f[13].heure, 21);
  assert.equal(f[13].actuelle, true);
  assert.equal(f[13].jour, false);
});

test('la frise tient compte du changement d’heure survenant dans la journée', async () => {
  const m = await import('../modules/horloge/portail/horloge-modele.js');
  // Horloge figée à 1 h 30 à Paris, avant la bascule du 29 mars 2026 (02:00 → 03:00).
  const f = m.frise(new Date('2026-03-29T00:30:00Z'), 'Asia/Tokyo', 'Europe/Paris');
  assert.equal(f[1].heure, 9);   // avant la bascule : +8 h
  assert.equal(f[12].heure, 19); // après la bascule : +7 h
  assert.equal(f[12].jour, true);
  assert.equal(f.filter((c) => c.actuelle).length, 1);
  assert.equal(f[1].actuelle, true);
  // Retour à l'heure d'hiver le 25 octobre 2026 : midi à Paris = 20 h à Tokyo (+8 h).
  const g = m.frise(new Date('2026-10-24T23:30:00Z'), 'Asia/Tokyo', 'Europe/Paris');
  assert.equal(g[12].heure, 20);
});

test('la frise signale l’heure sautée ou répétée, quel que soit l’instant d’ouverture', async () => {
  const m = await import('../modules/horloge/portail/horloge-modele.js');
  const LA = 'America/Los_Angeles';
  // 8 mars 2026 : à Los Angeles, 2 h n'existe pas (02:00 → 03:00).
  for (const t of ['2026-03-08T09:30:00Z', '2026-03-08T10:30:00Z']) {
    const f = m.frise(new Date(t), 'America/New_York', LA);
    assert.equal(f[2].inexistante, true, t);
    assert.equal(f[2].heure, null, t);
    assert.equal(f[2].jour, false, t);
    assert.equal(f.filter((c) => c.inexistante).length, 1, t);
    assert.equal(f[1].heure, 5, t);   // 1 h PST = 09:00 UTC ; New York est déjà passé à l'heure d'été (07:00 UTC)
    assert.equal(f[3].heure, 6, t);   // 3 h = 6 h à New York (PDT, après)
  }
  const a = m.frise(new Date('2026-03-08T09:30:00Z'), 'America/New_York', LA);
  const b = m.frise(new Date('2026-03-08T10:30:00Z'), 'America/New_York', LA);
  assert.deepEqual(a.map((c) => c.heure), b.map((c) => c.heure));
  // 1er novembre 2026 : 1 h a lieu deux fois à Los Angeles ; première occurrence = 1 h PDT = 08:00 UTC = 3 h à New York (déjà revenu à l'heure d'hiver à 06:00 UTC).
  for (const t of ['2026-11-01T07:30:00Z', '2026-11-01T09:30:00Z']) {
    const f = m.frise(new Date(t), 'America/New_York', LA);
    assert.equal(f[1].repetee, true, t);
    assert.equal(f[1].heure, 3, t);
    assert.equal(f[2].heure, 5, t);   // 2 h PST = 10:00 UTC = 5 h à New York
    assert.equal(f.filter((c) => c.repetee).length, 1, t);
    assert.equal(f.filter((c) => c.inexistante).length, 0, t);
  }
  // Un jour ordinaire n'a ni case sautée ni case répétée.
  const n = m.frise(new Date('2026-06-15T12:00:00Z'), 'Asia/Tokyo', LA);
  assert.ok(n.every((c) => !c.inexistante && !c.repetee));
});
