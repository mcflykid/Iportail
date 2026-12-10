import test from 'node:test';
import { verifierPlacementModule } from '../../../test/placement-module.mjs';

test('le placement Horloge survit à la désactivation, qui retire le widget et sa feuille',
  (t) => verifierPlacementModule(t, 'horloge', 'meteo'));
