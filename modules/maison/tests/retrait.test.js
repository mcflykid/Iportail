import test from 'node:test';
import { verifierRetraitPrive } from '../../../test/placement-module.mjs';

test('le retrait de maison préserve la disposition et masque ses ressources',
  (t) => verifierRetraitPrive(t, 'maison', 'prive-activite', { type: 'prive-activite', config: {} }));
