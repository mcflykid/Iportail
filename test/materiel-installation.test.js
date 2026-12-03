import test from 'node:test';
import assert from 'node:assert/strict';
import { issuesDepuisMesures } from '../server/supervision/familles.js';
import { mesuresSynology } from '../server/supervision/synology.js';
import { construireReseau } from '../server/prive/sources/reseau-topologie.js';

test('la carte utilise les ports remontés et le nom du commutateur déclaré', () => {
  const commutateur = { id: 'netgear', nom: 'Commutateur de test', type: 'switch', ip: '192.168.99.18' };
  const topologie = construireReseau({
    hotes: [{ primary_name: 'Poste de test', active: true, l2ident: { id: '02:00:00:00:01:02' } }],
    profils: [commutateur],
    portsSwitch: [{ id: 2, link: 'up' }, { id: 12, link: 'up', mac_list: [{ mac: '02:00:00:00:01:02' }] }],
  });
  const noeud = topologie.arbre.enfants[0].enfants[0].enfants.find(n => n.id === 'netgear');
  assert.equal(noeud.nom, commutateur.nom);
  assert.deepEqual(noeud.enfants.map(n => n.id), ['netgear-2', 'netgear-12']);
  assert.equal(noeud.enfants[1].enfants[0].nom, 'Poste de test');
});

test('la carte sans matériel déclaré ne fabrique pas de ports de commutateur', () => {
  const topologie = construireReseau({ hotes: [] });
  assert.equal(topologie.arbre.enfants[0].enfants[0].enfants.length, 0);
});

test('un NAS avec un autre nombre de disques utilise les mesures et le seuil explicite', () => {
  const mesures = mesuresSynology({ disks: [{ bay: 1, temp: 32 }, { bay: 12, temp: 57 }] });
  assert.equal(mesures.nas_count, 2);
  assert.equal(mesures.nas_t_12, 57);
  const qualifier = (attendus) => issuesDepuisMesures(mesures, undefined, [], attendus);
  assert.ok(qualifier().some(i => i.nom === 'synology:baie:12:temperature' && i.presente));
  assert.ok(!qualifier().some(i => i.nom === 'synology:inventaire'));
  assert.ok(qualifier(2).some(i => i.nom === 'synology:inventaire' && !i.presente));
  assert.ok(qualifier(3).some(i => i.nom === 'synology:inventaire' && i.presente));
});
