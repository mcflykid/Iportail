import test from 'node:test';
import { verifierRetraitPrive } from '../../../test/placement-module.mjs';

test('le retrait de appletv préserve la disposition et masque ses ressources',
  (t) => verifierRetraitPrive(t, 'appletv', 'appletv', { type: 'prive-appareil', config: { appareil: 'appletv' } }));
