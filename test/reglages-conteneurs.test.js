// Réglages > Conteneurs (refonte du 8/12/2026) : quels conteneurs passent dans « À vérifier », et pourquoi.
import assert from 'node:assert/strict';
import test from 'node:test';
import './charger-interface.mjs';

const { aVerifier } = await import('../web/admin/reglages-conteneurs.js');
const libelle = (etat) => ({ exited: 'Arrêté', restarting: 'Redémarre' })[etat] ?? etat;

test('seule une nouvelle version publiée allume « Mise à jour publiée » (#741)', () => {
  assert.deepEqual(aVerifier({ etat: 'running', maj: 'disponible' }, libelle), { code: 'maj', texte: 'Mise à jour publiée' });
  for (const maj of ['a-jour', 'epinglee', 'inconnu', undefined, 'autre']) {
    assert.equal(aVerifier({ etat: 'running', sante: 'sain', maj }, libelle), null, String(maj));
  }
});

test('une panne ou un arrêt passe avant la mise à jour', () => {
  assert.deepEqual(aVerifier({ etat: 'running', sante: 'defaillant', maj: 'disponible' }, libelle), { code: 'defaillant', texte: 'Signale une panne' });
  assert.deepEqual(aVerifier({ etat: 'exited', maj: 'disponible' }, libelle), { code: 'exited', texte: 'Arrêté' });
  assert.deepEqual(aVerifier({ etat: 'restarting' }, libelle), { code: 'restarting', texte: 'Redémarre' });
});

test('sans résumé Docker, rien n’est signalé', () => {
  assert.equal(aVerifier(undefined, libelle), null);
  assert.equal(aVerifier({ etat: 'running', sante: 'sain' }, libelle), null);
});
