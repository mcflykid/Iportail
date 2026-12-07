import assert from 'node:assert/strict';
import test from 'node:test';
import { disquesDuChassis, resumeBaies } from '../portail/synology-facade.js';

const donnees = (champs) => ({ nom: 'Synology DS1813+', disquesDisponibles: true,
  disques: [{ position: 2, etat: 'normal' }], ...champs });

test('le DS1813+ montre ses huit emplacements et signale les disques non détectés', () => {
  const disques = disquesDuChassis(donnees());
  assert.deepEqual(disques.map((d) => d.position), [1, 2, 3, 4, 5, 6, 7, 8]);
  assert.equal(disques.filter((d) => d.nonDetecte).length, 7);
  assert.equal(resumeBaies(donnees()).baies[0].etat, 'Disque non détecté');
});

test('sans inventaire ou sur un autre modèle, aucun emplacement n’est inventé', () => {
  assert.equal(disquesDuChassis(donnees({ disquesDisponibles: false })).length, 1);
  assert.equal(disquesDuChassis(donnees({ nom: 'DS920+' })).length, 1);
});
