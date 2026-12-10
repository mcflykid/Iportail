// Météo : forme des données (jour, max/min, prochaines heures), valeurs invalides ignorées.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { creerMeteo } from '../modules/meteo/sources.mjs';
import { avecReleves, entetesReleve } from '../server/releve.js';

const lecture = { widgets: { meteo: { type: 'meteo', config: { ville: 'Paris', lat: 48.85, lon: 2.35 } } } };
const heures = Array.from({ length: 48 }, (_, i) => `2026-11-${String(23 + Math.floor(i / 24)).padStart(2, '0')}T${String(i % 24).padStart(2, '0')}:00`);

test('météo complète : maximum, minimum et six prochaines heures à partir de l’heure courante', async () => {
  const appeler = async (url) => {
    assert.ok(url.startsWith('https://api.open-meteo.com/'), 'adresse fixe');
    return new Response(JSON.stringify({ current: { time: '2026-11-23T18:15', temperature_2m: 14.66, apparent_temperature: 13.2, weather_code: 2, is_day: 0 },
      daily: { temperature_2m_max: [17.4], temperature_2m_min: [9.2] }, hourly: { time: heures, temperature_2m: heures.map((_, i) => 10 + i * 0.4), weather_code: heures.map(() => 3) } }));
  };
  const m = await creerMeteo({ lireDisposition: () => lecture, appeler }).lire();
  assert.equal(m.max, 17); assert.equal(m.min, 9); assert.equal(m.jour, false);
  assert.equal(m.heures.length, 6);
  assert.equal(m.heures[0].h, 18, 'part de l’heure courante');
  assert.deepEqual(m.heures.map((h) => h.h), [18, 19, 20, 21, 22, 23]);
});

test('réponse partielle ou invalide : les champs facultatifs deviennent null / vide, jamais d’erreur', async () => {
  const appeler = async () => new Response(JSON.stringify({ timezone: 'Fictif/Invalide',
    current: { time: 'bizarre', temperature_2m: 12, weather_code: 0, is_day: 1 }, daily: { temperature_2m_max: ['x'] },
    hourly: { time: ['2026-11-23T10:00'], temperature_2m: ['y'], weather_code: [1] } }));
  const m = await creerMeteo({ lireDisposition: () => lecture, appeler }).lire();
  assert.equal(m.max, null); assert.equal(m.min, null); assert.deepEqual(m.heures, []);
  assert.equal(m.fuseau, null);
  assert.equal(m.temperature, 12);
});

test('réponse trop grosse : lecture interrompue, widget en erreur maîtrisée', async () => {
  const gros = new ReadableStream({ start(c) { c.enqueue(new Uint8Array(40 * 1024)); c.enqueue(new Uint8Array(40 * 1024)); c.close(); } });
  const appeler = async () => new Response(gros);
  const m = await creerMeteo({ lireDisposition: () => lecture, appeler, journal: () => {} }).lire();
  assert.equal(m, null);
});

test('les prévisions suivent Toronto même si le portail est déjà au lendemain à Tokyo', async () => {
  const d = { reglages: { region: { fuseau: 'Asia/Tokyo' } }, widgets: {
    meteo: { type: 'meteo', config: { ville: 'Toronto', lat: 43.65, lon: -79.38 } },
  } };
  const meteo = creerMeteo({ lireDisposition: () => d, horloge: () => Date.parse('2026-11-30T23:00:00Z'),
    appeler: async (url) => {
      assert.equal(new URL(url).searchParams.get('timezone'), 'auto');
      return Response.json({
        timezone: 'America/Toronto',
        current: { time: '2026-11-30T18:00', temperature_2m: 1, weather_code: 0 },
        hourly: { time: ['2026-11-30T18:00'], temperature_2m: [1], weather_code: [0] },
        daily: { time: ['2026-11-30'], temperature_2m_max: [4], temperature_2m_min: [-2],
          weather_code: [0], sunset: ['2026-11-30T16:44'] },
      });
    } });
  const resultat = await meteo.lire();
  assert.equal(resultat.fuseau, 'America/Toronto');
  assert.equal(resultat.jours[0].date, '2026-11-30');
  assert.equal(resultat.heures[0].h, 18);
  assert.equal(resultat.details.coucher, '16:44');
});

test('la fraîcheur météo suit la mesure de la source, y compris en cache et en panne', async () => {
  let maintenant = Date.parse('2026-11-30T23:05:00Z');
  let tentatives = 0;
  const meteo = creerMeteo({
    lireDisposition: () => lecture, horloge: () => maintenant, journal() {},
    appeler: async () => {
      if (++tentatives > 1) throw new Error('Panne fictive');
      return Response.json({ utc_offset_seconds: -18_000,
        current: { time: '2026-11-30T18:00', temperature_2m: 12, weather_code: 0 } });
    },
  });
  const lire = () => avecReleves(async () => {
    const valeur = await meteo.lire();
    return { valeur, entetes: entetesReleve() };
  });
  const [premier, simultane] = await Promise.all([lire(), lire()]);
  assert.deepEqual(simultane, premier, 'chaque réponse issue de la collecte partagée reçoit son âge');
  assert.equal(premier.entetes['X-Releve-Age'], '300');
  maintenant += 60_000;
  const cache = await lire();
  assert.equal(cache.valeur, premier.valeur);
  assert.equal(cache.entetes['X-Releve-Age'], '360');
  assert.equal(tentatives, 1);
  maintenant += 15 * 60_000;
  // #493 : à l’expiration, le dernier relevé est rendu tout de suite pendant la collecte en arrière-plan.
  const renouvellement = await lire();
  assert.equal(renouvellement.valeur, premier.valeur);
  assert.equal(renouvellement.entetes['X-Releve-Age'], '1260');
  assert.equal(renouvellement.entetes['X-Releve-Actualisation'], '1');
  await new Promise(resoudre => setTimeout(resoudre, 0));
  const panne = await lire();
  assert.equal(panne.valeur, premier.valeur);
  assert.equal(panne.entetes['X-Releve-Echec'], '1');
  assert.equal(tentatives, 2);
  maintenant += 60_000;
  assert.equal((await lire()).entetes['X-Releve-Echec'], '1');
});

test('la météo sans horaire source exploitable ne reçoit aucun âge', async () => {
  for (const [time, offset] of [[undefined, 0], ['2026-11-30T18:00', undefined],
    ['2026-02-30T18:00', 0], ['2026-12-01T18:00', 0]]) {
    const meteo = creerMeteo({
      lireDisposition: () => lecture, horloge: () => Date.parse('2026-11-30T23:05:00Z'),
      appeler: async () => Response.json({ utc_offset_seconds: offset,
        current: { time, temperature_2m: 12, weather_code: 0 } }),
    });
    await avecReleves(async () => {
      assert.equal((await meteo.lire()).temperature, 12);
      assert.deepEqual(entetesReleve(), {});
    });
  }
});
