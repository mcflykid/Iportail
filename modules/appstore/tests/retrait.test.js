import test from 'node:test';
import { verifierRetraitPrive } from '../../../test/placement-module.mjs';

test('le retrait de appstore préserve la disposition et masque ses ressources',
  (t) => verifierRetraitPrive(t, 'appstore'));
