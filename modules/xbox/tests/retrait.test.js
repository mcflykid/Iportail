import test from 'node:test';
import { verifierRetraitPrive } from '../../../test/placement-module.mjs';

test('le retrait de xbox préserve la disposition et masque ses ressources',
  (t) => verifierRetraitPrive(t, 'xbox', 'xbox', { type: 'prive-appareil', config: { appareil: 'xbox' } }));
