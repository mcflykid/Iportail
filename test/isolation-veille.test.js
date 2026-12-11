import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import { PassThrough } from 'node:stream';
import test from 'node:test';
import * as psn from '../server/prive/sources/playstation-psnawp.js';

test('PlayStation attend la fin de la lecture puis cinq minutes, et mutualise le réveil après la sortie', async t => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const enfants = [];
  function lancer() {
    const enfant = Object.assign(new EventEmitter(), { stdin: new PassThrough(), stdout: new PassThrough(), signaux: [],
      kill(signal) { this.signaux.push(signal); } });
    enfants.push(enfant);
    return enfant;
  }
  assert.equal(typeof psn.creerLecteurPython, 'function');
  const lire = psn.creerLecteurPython({ lancer });
  const attente = lire('fictif');
  enfants[0].stdout.write('{}\n');
  await attente;
  t.mock.timers.tick(240_000);
  lire.presence();
  t.mock.timers.tick(299_999);
  assert.equal(enfants[0].stdin.read().toString(), 'lire\n');
  assert.deepEqual(enfants[0].signaux, []);
  const lecture = lire('fictif');
  t.mock.timers.tick(1);
  assert.deepEqual(enfants[0].signaux, []);
  enfants[0].stdout.write('{}\n');
  await lecture;
  t.mock.timers.tick(300_000);
  assert.deepEqual(enfants[0].signaux, ['SIGTERM']);
  const rafale = Array.from({ length: 10 }, () => lire('fictif'));
  assert.equal(enfants.length, 1);
  enfants[0].emit('close');
  await new Promise(ok => setImmediate(ok));
  assert.equal(enfants.length, 2);
  assert.equal(enfants[1].stdin.read().toString(), 'lire\n');
  enfants[1].stdout.write('{"generation":2}\n');
  for (const reponse of await Promise.all(rafale)) assert.deepEqual(reponse, { generation: 2 });
  const fin = lire.fermer();
  enfants[1].emit('close');
  await fin;
});
