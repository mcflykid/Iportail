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

test('prévisions enrichies : horizon borné et heures locales pendant le retour à l’heure d’hiver', async () => {
  const seconde = (iso) => Date.parse(iso + 'Z') / 1000;
  const debut = seconde('2026-10-24T21:00');
  const times = Array.from({ length: 33 }, (_, i) => debut + i * 3600);
  const actuel = seconde('2026-10-25T01:15');
  const pl = times.map((_, i) => ({ 1: 9, 2: 0.5, 5: 1.7 })[i] ?? 0);
  const meteo = creerMeteo({ lireDisposition: () => lecture, horloge: () => (actuel + 300) * 1000, appeler: async (url, options) => {
    const requete = new URL(url);
    assert.equal(requete.origin + requete.pathname, 'https://api.open-meteo.com/v1/meteofrance');
    assert.equal(options.redirect, 'error');
    assert.equal(requete.searchParams.get('forecast_days'), '4');
    assert.equal(requete.searchParams.get('timeformat'), 'unixtime');
    assert.equal(requete.searchParams.get('past_days'), '1');
    return Response.json({ timezone: 'Europe/Paris', utc_offset_seconds: 3600,
      current: { time: actuel, temperature_2m: 0, weather_code: 3, wind_direction_10m: 0, dew_point_2m: 0 },
      hourly: { time: times, temperature_2m: times.map(() => 0), weather_code: times.map(() => 3), precipitation: pl,
        precipitation_probability: times.map(() => 0), cloud_cover: times.map(() => 0), wind_speed_10m: times.map(() => 0),
        surface_pressure: times.map((_, i) => 1000 + i / 2), is_day: times.map(() => 0) },
      daily: { time: ['2026-10-23T23:00', '2026-10-24T23:00', '2026-10-25T23:00', '2026-10-26T23:00',
        '2026-10-27T23:00', '2026-10-28T23:00'].map(seconde), temperature_2m_max: [20, 10, 9, null, null, 8],
        temperature_2m_min: [8, 0, 0, null, null, 5], weather_code: [3, 3, 0, null, null, 0], uv_index_max: [6, 2.7],
        sunrise: [null, seconde('2026-10-25T06:32')], sunset: [null, seconde('2026-10-25T16:20')] },
    });
  } });
  await avecReleves(async () => {
    const m = await meteo.lire();
    assert.equal(entetesReleve()['X-Releve-Age'], '300');
    assert.equal(m.dateJour, '2026-10-25');
    assert.equal(m.heures[0].h, 2, 'l’heure courante est la seconde occurrence de 02 h');
    assert.equal(m.heures[1].h, 3);
    assert.equal(m.heures[0].pluie, 0);
    assert.equal(m.heures[0].nuages, 0);
    assert.equal(m.heures[0].vent, 0);
    assert.equal(m.heures[0].jour, false);
    assert.equal(m.heures.length, 6);
    assert.equal(m.prochaines.length, 24);
    assert.deepEqual(m.jours.map((j) => j.date), ['2026-10-25', '2026-10-26']);
    assert.equal(m.max, 10);
    assert.equal(m.details.uv, 2.7);
    assert.equal(m.details.directionVent, 0);
    assert.equal(m.details.pointRosee, 0);
    assert.equal(m.details.tendancePression, 1.5);
    assert.deepEqual(m.details.precipitations, { ecoulees: 0.5, prevues: 1.7, prochaine: { debut: '02:00', fin: '03:00', mm: 1.7 } });
    assert.equal(m.details.lever, '07:32');
    assert.equal(m.details.coucher, '17:20');
    assert.equal(m.details.dureeJour, 588);
  });
});

test('à minuit et au passage à l’heure d’été, une série incomplète reste distincte d’un cumul nul', async () => {
  const debut = Date.parse('2026-03-28T19:00Z') / 1000;
  const time = Array.from({ length: 28 }, (_, i) => debut + i * 3600);
  const lire = (i, valeurs) => creerMeteo({ lireDisposition: () => lecture, appeler: async () => Response.json({
    timezone: 'Europe/Paris', utc_offset_seconds: i === 4 ? 3600 : 7200,
    current: { time: time[i], temperature_2m: 20, weather_code: 1 },
    hourly: { time, temperature_2m: time.map(() => 10), weather_code: time.map(() => 1),
      surface_pressure: time.map((_, n) => n === 5 ? null : 1000), precipitation: valeurs },
  }) }).lire();
  const secs = time.map(() => 0);
  const minuit = await lire(4, secs);
  assert.deepEqual(minuit.details.precipitations, { ecoulees: 0, prevues: 0, prochaine: null });
  assert.equal(minuit.details.tendancePression, 0, 'la fenêtre de 3 h peut traverser minuit');
  assert.deepEqual(minuit.heures.map((h) => h.h), [0, 1, 3, 4, 5, 6]);
  const partiel = await lire(8, secs.map((v, i) => i === 5 || i === 12 ? null : v));
  assert.deepEqual(partiel.details.precipitations, { ecoulees: null, prevues: null, prochaine: null });
  assert.equal(partiel.details.tendancePression, null);
  const absentes = await lire(4, undefined);
  assert.equal(absentes.details.precipitations, null);
});

test('une panne ne prolonge pas le dernier relevé au-delà du plafond de fraîcheur', async () => {
  let maintenant = Date.parse('2026-10-25T10:00Z');
  let tentatives = 0;
  const meteo = creerMeteo({ lireDisposition: () => lecture, horloge: () => maintenant, journal() {},
    appeler: async () => {
      if (++tentatives > 1) throw new Error('Panne fictive');
      return Response.json({ current: { temperature_2m: 12, weather_code: 3 } });
    },
  });
  assert.equal((await meteo.lire()).temperature, 12);
  maintenant += 59 * 60_000;
  assert.equal((await meteo.lire()).temperature, 12);
  await new Promise((ok) => setImmediate(ok));
  maintenant += 2 * 60_000;
  assert.equal(await meteo.lire(), null);
});
