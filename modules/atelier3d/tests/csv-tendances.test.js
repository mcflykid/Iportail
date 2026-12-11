import { test } from 'node:test';
import assert from 'node:assert/strict';
import { csvTendances } from '../csv-tendances.mjs';

test('export CSV conserve les valeurs inconnues et annonce une couverture partielle', () => {
  const csv = csvTendances({ etat: 'disponible', historique_complet: false, jours: [
    { jour: '2026-12-11', impressions: null, minutes: null, durees_connues: 0 },
    { jour: '2026-12-10', impressions: 2, minutes: 0, durees_connues: 1 },
  ] });
  assert.match(csv, /Historique partiel/);
  assert.match(csv, /"2026-12-11","","","0"/);
  assert.match(csv, /"2026-12-10","2","0","1"/);
});

test('export CSV refuse un agrégat absent ou hors période', () => {
  assert.equal(csvTendances({ etat: 'indisponible', jours: [] }), null);
  assert.equal(csvTendances({ etat: 'disponible', jours: Array(31).fill({}) }), null);
});

test('les mêmes extrêmes thermiques que la table sont exportés, y compris les zéros', () => {
  const etat = { etat: 'disponible', historique_complet: false, archive_disponible: true, jours: [
    { jour: '2026-01-02', impressions: 0, minutes: null, durees_connues: 0, temperatures: [[-2, 0], null] },
  ] };
  const csv = csvTendances(etat);
  const [entete, valeurs] = csv.trim().split('\r\n');
  assert.match(entete, /Buse min.*Buse max.*Plateau min.*Plateau max/);
  assert.match(valeurs, /"-2","0","",""/);
  assert.match(valeurs, /Historique partiel/);
  assert.equal(valeurs.split(',').length, entete.split(',').length);
  etat.jours[0].temperatures = [['=1+1', 17], null];
  assert.equal(csvTendances(etat), null);
});
