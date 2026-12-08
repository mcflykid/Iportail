// Santé SMART (#753) : le superviseur n’ouvre le canal IPC du portail et ne lance la collecte que si l’option est active.
import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import test from 'node:test';
import { superviser } from '../server/superviseur.js';

function scene(smart, env = { PATH: '/bin', IPORTAIL_SMART_CANAL: '1' }) {
  const lances = [], collectes = [];
  const lancer = (executable, args, options) => {
    const enfant = Object.assign(new EventEmitter(), { args, options, envoyes: [], connected: true, kill() {},
      send(m, rappel) { this.envoyes.push(m); rappel?.(); } });
    lances.push(enfant);
    return enfant;
  };
  const demarrerSmart = (options) => { const c = { options, arrete: false, arreter() { this.arrete = true; } }; collectes.push(c); return c; };
  const superviseur = superviser({ plan: { motif: 'absente', proxy: null }, smart, demarrerSmart, env, lancer, signaux: new EventEmitter(),
    sortir() {}, executable: 'node', minuteur: (f) => f, annuler() {} });
  return { lances, collectes, superviseur };
}

test('SMART inactif : pas de canal IPC, pas de collecte, variable du canal retirée', () => {
  const { lances, collectes } = scene({ actif: false });
  assert.equal(lances[0].options.stdio, 'inherit');
  assert.equal(lances[0].options.env.IPORTAIL_SMART_CANAL, undefined);
  assert.deepEqual(collectes, []);
});

test('SMART actif : canal IPC vers le seul portail, envoi tant qu’il est connecté, arrêt avec le superviseur', () => {
  const { lances, collectes, superviseur } = scene({ actif: true });
  const [portail] = lances;
  assert.deepEqual(portail.options.stdio, ['inherit', 'inherit', 'inherit', 'ipc']);
  assert.equal(portail.options.env.IPORTAIL_SMART_CANAL, '1');
  assert.equal(collectes.length, 1);
  collectes[0].options.envoyer({ type: 'smart', releve: 1, disques: [] });
  portail.connected = false;
  collectes[0].options.envoyer({ type: 'smart', releve: 2, disques: [] });
  assert.deepEqual(portail.envoyes.map((m) => m.releve), [1]);
  // Sens unique : aucun écouteur de messages du portail.
  assert.equal(portail.listenerCount('message'), 0);
  superviseur.arreter(0);
  assert.ok(collectes[0].arrete);
});
