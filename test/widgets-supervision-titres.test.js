import assert from 'node:assert/strict';
import test from 'node:test';
import { appIconeWidget } from '../web/public/widgets.js';

test('les titres de supervision du serveur n’ont plus d’icône d’application', () => {
  for (const type of ['prive-stats-cpu', 'prive-stats-memoire', 'prive-stats-reseau', 'prive-stats-disques',
    'prive-stats-temperatures', 'prive-conteneurs-sante', 'prive-services']) {
    assert.equal(appIconeWidget({ type }), null, type);
  }
  assert.equal(appIconeWidget({ type: 'prive-stats-freebox' }), 'freebox');
  assert.equal(appIconeWidget({ type: 'disques', config: { source: 'synology' } }), 'synology');
});
