import test from 'node:test';
import { verifierRetraitPrive } from '../../../test/placement-module.mjs';

test('le retrait de synology préserve la disposition et masque ses ressources',
  (t) => verifierRetraitPrive(t, 'synology', 'synology', { type: 'prive-appareil', config: { appareil: 'synology' } }));
