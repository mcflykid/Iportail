import assert from 'node:assert/strict';
import test from 'node:test';
import { readFileSync } from 'node:fs';
import { valider } from '../server/disposition.js';

test('les trois widgets retirés disparaissent sans déplacer les autres widgets', () => {
  const d = JSON.parse(readFileSync(new URL('../data/disposition.defaut.json', import.meta.url), 'utf8'));
  d.widgets = {
    reseau: { type: 'prive-reseau', label: 'Réseau domestique', config: {} },
    serveur: { type: 'prive-serveur', label: 'Serveur', config: { machine: 'nexus' } },
    equipements: { type: 'prive-stats-equipements', label: 'Températures des équipements', config: {} },
    appareil: { type: 'prive-serveur', label: 'Débits Freebox', config: { machine: 'freebox', variante: 'freebox-debits' } },
    temperatures: { type: 'prive-stats-temperatures', label: 'Températures du serveur', config: {} },
    machines: { type: 'prive-machines', label: 'Machines', config: {} },
  };
  const appareil = { type: 'widget', id: 'appareil', col: 4, lig: 4, w: 4, h: 2 };
  const temperatures = { type: 'widget', id: 'temperatures', col: 0, lig: 0, w: 4, h: 4 };
  const machines = { type: 'widget', id: 'machines', col: 0, lig: 4, w: 4, h: 2 };
  d.pages = [
    { id: 'publique', elements: [{ type: 'systeme', id: 'horloge', col: 0, lig: 0, w: 1, h: 1 }] },
    { id: 'ancienne', prive: true, elements: [{ type: 'widget', id: 'reseau', col: 0, lig: 0, w: 4, h: 6 }] },
    { id: 'privee', prive: true, elements: [temperatures, machines, appareil,
      { type: 'widget', id: 'serveur', col: 8, lig: 0, w: 4, h: 6 },
      { type: 'widget', id: 'equipements', col: 4, lig: 0, w: 4, h: 2 }] },
  ];
  const resultat = valider(d, { lectureHistorique: true });
  assert.equal(resultat.ok, true, resultat.erreurs?.join(' | '));
  assert.deepEqual(Object.keys(resultat.disposition.widgets).sort(), ['appareil', 'machines', 'temperatures']);
  assert.deepEqual(resultat.disposition.widgets.appareil.config, { appareil: 'freebox', variante: 'freebox-debits' });
  assert.deepEqual(resultat.disposition.pages.find((p) => p.id === 'privee').elements, [temperatures, machines, appareil]);
  assert.ok(valider(resultat.disposition).ok);
});
