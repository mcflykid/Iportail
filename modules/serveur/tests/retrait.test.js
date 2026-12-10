import test from 'node:test';
import { verifierRetraitPrive } from '../../../test/placement-module.mjs';

test('le retrait de serveur préserve la disposition et masque ses ressources',
  (t) => verifierRetraitPrive(t, 'serveur', 'sante-disques', { type: 'disques', config: { source: 'smart' } }));
