import test from 'node:test';
import { verifierPlacementModule } from '../../../test/placement-module.mjs';

test('le placement Sorties survit au retrait de Calendrier avec son identifiant historique',
  (t) => verifierPlacementModule(t, 'calendrier', 'horloge', { type: 'sorties', feuilleWidget: true }));
