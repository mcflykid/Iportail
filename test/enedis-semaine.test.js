// Courbes Linky de 7 jours (décision du propriétaire, 1er décembre 2026) : carte de chaleur heure × jour. Les courbes 30 minutes
// sont déjà conservées dans le relevé Enedis du volume (fusion bornée à 20 000 points) ; la réponse privée expose les 7 derniers jours.
import assert from 'node:assert/strict';
import test from 'node:test';
import { demoEnedis, presenterEnedis } from '../server/prive/sources/enedis.js';

const deux = (n) => String(n).padStart(2, '0');
// Courbe fictive de `jours` journées complètes jusqu’au 2026-11-30 inclus : 48 demi-heures (la dernière se termine à 00:00 le lendemain).
function courbe(jours) {
  const lectures = [];
  for (let j = jours - 1; j >= 0; j--) {
    const jour = new Date(Date.UTC(2026, 10, 30 - j));
    for (let i = 1; i <= 48; i++) {
      const t = new Date(jour.getTime() + i * 30 * 60 * 1000);
      const date = `${t.getUTCFullYear()}-${deux(t.getUTCMonth() + 1)}-${deux(t.getUTCDate())} ${deux(t.getUTCHours())}:${deux(t.getUTCMinutes())}:00`;
      lectures.push({ date, value: String(300 + j * 10 + i), interval_length: 'PT30M' });
    }
  }
  return { meter_reading: { reading_type: { unit: 'W' }, interval_reading: lectures } };
}

test('la réponse expose les 7 derniers jours de courbe, 48 demi-heures chacun, du plus ancien au plus récent', () => {
  const d = presenterEnedis({ quotidien: null, courbe: courbe(10), maj: '2026-12-01T08:00:00Z' });
  assert.equal(d.semaine.length, 7);
  assert.deepEqual(d.semaine.map(({ date }) => date), ['2026-11-24', '2026-11-25', '2026-11-26', '2026-11-27', '2026-11-28', '2026-11-29', '2026-11-30']);
  for (const jour of d.semaine) {
    assert.equal(jour.points.length, 48, jour.date);
    assert.deepEqual(Object.keys(jour.points[0]).sort(), ['heure', 'w']);
    assert.equal(jour.points[0].heure, '00:30');
    assert.equal(jour.points.at(-1).heure, '00:00');
  }
  // La courbe du dernier jour reste celle d’hier, inchangée.
  assert.equal(d.courbe.date, '2026-11-30');
  assert.deepEqual(d.semaine.at(-1).points, d.courbe.points.map(({ heure, w }) => ({ heure, w })));
});

test('moins de 7 jours connus : seulement ceux-là ; aucune courbe : semaine vide', () => {
  assert.equal(presenterEnedis({ quotidien: null, courbe: courbe(3), maj: null }).semaine.length, 3);
  assert.deepEqual(presenterEnedis({ quotidien: null, courbe: null, maj: null }).semaine, []);
});

test('bornes : 7 jours au plus, 144 points au plus par jour, valeurs entières', () => {
  // Pas de 10 minutes sur 2 jours : 144 points par jour, jamais plus.
  const fine = { meter_reading: { reading_type: { unit: 'W' }, interval_reading: Array.from({ length: 2 * 144 + 30 }, (_, i) => {
    const t = new Date(Date.UTC(2026, 10, 29) + (i + 1) * 10 * 60 * 1000);
    return { date: `${t.getUTCFullYear()}-${deux(t.getUTCMonth() + 1)}-${deux(t.getUTCDate())} ${deux(t.getUTCHours())}:${deux(t.getUTCMinutes())}:00`, value: '412.7', interval_length: 'PT10M' };
  }) } };
  const d = presenterEnedis({ quotidien: null, courbe: fine, maj: null });
  assert.ok(d.semaine.length <= 7);
  for (const jour of d.semaine) {
    assert.ok(jour.points.length <= 144);
    assert.ok(jour.points.every(({ w }) => Number.isInteger(w)));
  }
});

test('la démonstration fournit aussi 7 jours, marqués comme démonstration', () => {
  const d = demoEnedis(Date.parse('2026-11-26T09:00:00Z'));
  assert.equal(d.demo, true);
  assert.equal(d.semaine.length, 7);
  assert.ok(d.semaine.every(({ points }) => points.length === 48));
});
