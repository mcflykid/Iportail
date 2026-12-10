import test from 'node:test';
import { verifierRetraitPrive } from '../../../test/placement-module.mjs';

test('le retrait de playstation préserve la disposition et masque ses ressources',
  (t) => verifierRetraitPrive(t, 'playstation', 'playstation', { type: 'prive-appareil', config: { appareil: 'playstation' } }));
