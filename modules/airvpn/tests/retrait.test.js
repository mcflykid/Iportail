import test from 'node:test';
import { verifierRetraitPrive } from '../../../test/placement-module.mjs';

test('le retrait de airvpn préserve la disposition et masque ses ressources',
  (t) => verifierRetraitPrive(t, 'airvpn'));
