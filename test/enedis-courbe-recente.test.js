import test from 'node:test';
import assert from 'node:assert/strict';
import { fusionnerCourbesEnedis, lectures } from '../server/prive/sources/enedis.js';

test('la courbe récente remplace les points périmés sans effacer l’historique ni les zéros', () => {
  const courbe = (unit, values) => ({ meter_reading: { reading_type: { unit, interval_length: 'PT30M' },
    interval_reading: values.map(([date, value]) => ({ date, value })) } });
  const ancien = courbe('W', [['2026-11-26 00:00:00', 500], ['2026-11-27 00:00:00', 900]]);
  const recent = courbe('kW', [['2026-11-27 00:00:00', 0], ['2026-11-27 00:30:00', 1.2]]);
  const fusion = fusionnerCourbesEnedis(ancien, recent);
  assert.deepEqual(lectures(fusion).map(({ date, valeur, intervalleMinutes }) => [date, valeur, intervalleMinutes]), [
    ['2026-11-26 00:00:00', 500, 30], ['2026-11-27 00:00:00', 0, 30], ['2026-11-27 00:30:00', 1200, 30],
  ]);
  assert.deepEqual(fusionnerCourbesEnedis(fusion, recent), fusion);
});
