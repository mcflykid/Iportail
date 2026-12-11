import assert from 'node:assert/strict';
import test from 'node:test';
import { groupesConfidentialite } from '../web/admin/reglages-confidentialite.js';

test('Confidentialité regroupe les apps actives par accès et conserve les groupes vides', () => {
  const apps = [
    { id: 'notes', nom: 'Notes', statut: 'active', acces: ['coffre', 'internet'] },
    { id: 'carnet', nom: 'Carnet', statut: 'active', acces: ['internet'] },
    { id: 'essai', nom: 'Essai', statut: 'desactivee', acces: ['reseau-local'] },
    { id: 'album', nom: 'Album', statut: 'active', redemarrageRequis: true, acces: ['coffre'] },
  ];
  assert.deepEqual(groupesConfidentialite(apps).map(([titre, liste]) => [titre, liste.map(a => a.id)]),
    [['Internet', ['carnet', 'notes']], ['Réseau local', []], ['Coffre', ['notes']]]);
});
