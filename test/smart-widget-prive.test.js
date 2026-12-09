// Santé SMART (#753) : le widget reste privé. Il est refusé sur une page publique et absent de la projection publique.
import assert from 'node:assert/strict';
import test from 'node:test';
import { projectionPublique, valider, widgetPriveSeulement } from '../server/disposition.js';
import { varianteWidget } from '../web/public/widgets-variantes.js';

const disposition = (prive) => ({
  version: 3, rev: 1, reglages: {}, apps: {}, piles: {}, dossiers: {}, dock: [],
  widgets: {
    sante: { type: 'disques', label: 'Santé des disques', config: { source: 'smart', variante: 'smart' } },
    baies: { type: 'disques', label: 'Disques du serveur', config: { source: 'nexus', variante: 'nexus' } },
  },
  pages: [
    { id: 'accueil', elements: [{ type: 'widget', id: 'baies', col: 4, lig: 0, w: 4, h: 2 }, ...(prive ? [] : [{ type: 'widget', id: 'sante', col: 0, lig: 0, w: 4, h: 2 }])] },
    { id: 'serveur', prive: true, elements: prive ? [{ type: 'widget', id: 'sante', col: 0, lig: 0, w: 4, h: 2 }] : [] },
  ],
});

test('variante « Santé des disques » : petit et moyen, réservée au privé', () => {
  assert.deepEqual(varianteWidget('disques', 'smart').tailles, [[2, 2], [4, 2]]);
  assert.equal(widgetPriveSeulement({ type: 'disques', config: { source: 'smart' } }), true);
  assert.equal(widgetPriveSeulement({ type: 'disques', config: { variante: 'smart' } }), true);
  assert.equal(widgetPriveSeulement({ type: 'disques', config: { source: 'nexus' } }), false);
});

test('page privée acceptée, page publique refusée, projection publique sans le widget', () => {
  const privee = valider(disposition(true));
  assert.equal(privee.ok, true, JSON.stringify(privee.erreurs));
  assert.equal(privee.disposition.widgets.sante.config.source, 'smart');
  const publique = valider(disposition(false));
  assert.equal(publique.ok, false);
  assert.ok(publique.erreurs.some((e) => /sante/.test(e)));
  const projection = projectionPublique(privee.disposition);
  assert.doesNotMatch(JSON.stringify(projection), /smart|Santé des disques/);
});
