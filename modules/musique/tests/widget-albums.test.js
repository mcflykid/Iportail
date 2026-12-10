// Widget Musique : branchement dans la disposition et retrait avec le module. Le rendu et les commandes sont vérifiés
// dans un navigateur par la recette (tests/lecteur-rendu.mjs).
import test from 'node:test';
import { verifierPlacementModule } from '../../../test/placement-module.mjs';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { projectionPublique, valider } from '../../../server/disposition.js';
import { widgetDeModule } from '../../../web/public/widgets-modules.js';
import { definirModules } from '../../../web/public/modules-apps.js';

const defaut = JSON.parse(readFileSync(new URL('../../../data/disposition.defaut.json', import.meta.url), 'utf8'));
const avecWidget = (w, h) => {
  const d = structuredClone(defaut);
  d.widgets.musique = { type: 'musique', label: 'Musique', config: {} };
  d.pages = [{ id: 'page-1', elements: [{ type: 'widget', id: 'musique', col: 0, lig: 0, w, h }] }];
  return d;
};

test('le widget Musique s’enregistre en petit, moyen et grand, et le visiteur le voit', () => {
  for (const [w, h] of [[2, 2], [4, 2], [4, 4]]) {
    const v = valider(avecWidget(w, h));
    assert.deepEqual(v.erreurs ?? [], []);
    assert.equal(v.disposition.widgets.musique.type, 'musique');
    assert.equal(projectionPublique(v.disposition, new Set(['musique'])).widgets.musique?.type, 'musique');
  }
  assert.equal(valider(avecWidget(4, 6)).ok, false, 'pas de très grande taille');
});

test('module désactivé : le widget n’affiche rien et son code n’est pas chargé', (t) => {
  const fabrique = widgetDeModule('musique', '/introuvable.js', 'media');
  definirModules([]);
  t.after(() => definirModules([]));
  // Aucun document n’existe ici : créer une carte ou charger le module ferait échouer l’appel.
  assert.equal(fabrique({ type: 'musique', config: {} }, { w: 4, h: 4 }), null);
});

test('le retrait de Musique masque le script et la feuille du widget et conserve les albums placés', (t) =>
  verifierPlacementModule(t, 'musique', 'meteo', { feuilleWidget: true, widget: { type: 'musique', label: 'Albums', config: {} } }));
