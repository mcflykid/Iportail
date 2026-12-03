import assert from 'node:assert/strict';
import test from 'node:test';
import './charger-interface.mjs';

const { identifiantUnique, placeDansCategorie } = await import('../web/admin/apps-modele.js');

test('les IDs de clones restent uniques et dans la borne persistée', () => {
  const table = {};
  const base = 'ctr-' + 'conteneur'.repeat(6);
  const ids = Array.from({ length: 1200 }, () => {
    const id = identifiantUnique(base, table);
    table[id] = true;
    return id;
  });
  assert.equal(new Set(ids).size, ids.length);
  assert.ok(ids.every((id) => id.length <= 48 && /^[a-z0-9][a-z0-9_-]*$/.test(id)));
});

test('l’éditeur crée une page de catégorie après 50 pages pleines', () => {
  const pages = Array.from({ length: 50 }, (_, i) => ({ id: 'page-' + i, prive: true, elements: [] }));
  const resultat = placeDansCategorie(pages, 0, 1, 1, () => null, true);
  assert.equal(pages.length, 51);
  assert.equal(resultat.q, 50);
  assert.deepEqual(resultat.pos, { col: 0, lig: 0 });
  assert.equal(resultat.nouvelle, true);
});
