// Régressions d’affichage de l’Atelier 3D (#807), sur données fictives.
import assert from 'node:assert/strict';
import test from 'node:test';
import { titreImpression } from '../portail/historique.js';

test('une impression sans nom est titrée avec sa date', () => {
  assert.deepEqual(titreImpression('Impression sans nom', ' du 01/01 10:00'), ['Impression sans nom du 01/01 10:00', '']);
  assert.deepEqual(titreImpression('cube.gcode', ' du 01/01 10:00'), ['cube.gcode', ' du 01/01 10:00']);
});
