import test from 'node:test';
import { verifierPlacementModule } from '../../../test/placement-module.mjs';

test('le placement Météo survit à la désactivation, qui retire le widget, sa feuille et les prévisions',
  (t) => verifierPlacementModule(t, 'meteo', 'horloge', { routes: ['/api/meteo'] }));
