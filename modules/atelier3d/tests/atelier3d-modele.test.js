import assert from 'node:assert/strict';
import test from 'node:test';
import { couleursBobine, normaliserBobine } from '../portail/atelier3d-modele.js';

test('normalise les couleurs fabricant, les RGB ACE et préserve les inconnues', () => {
  assert.deepEqual(couleursBobine('#003594'), ['#003594']);
  assert.deepEqual(couleursBobine([0, 53, 148, 255, 0, 0]), ['#003594', '#FF0000']);
  assert.deepEqual(couleursBobine([1, 2, 3, 256, 2, 3]), ['#010203']);
  assert.deepEqual(couleursBobine('url(https://example.test)'), []);
  assert.deepEqual(normaliserBobine({ spool_loaded: true, material_type: 'PLA Basic',
    filament_sku: 'AHPLDB-105', color: '#000000', remaining_percent: 0 }), {
    slot: null, vide: false, matiere: 'PLA Basic', couleur: '#003594', nomCouleur: 'Blue',
    couleurApprochee: false, restant: 0,
  });
});

test('les bobines vides ou mal formées ne conservent pas une ancienne couleur ni un restant', () => {
  assert.deepEqual(normaliserBobine({ slot: 2, spool_loaded: false, color: '#ff0000', remaining_percent: 40 }), {
    slot: 2, vide: true, matiere: 'Vide', couleur: null, nomCouleur: null, couleurApprochee: false, restant: null,
  });
  assert.equal(normaliserBobine({ remaining_percent: 101 }).restant, null);
  assert.equal(normaliserBobine(null), null);
});
