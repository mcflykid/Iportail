import assert from 'node:assert/strict';
import { getEventListeners } from 'node:events';
import { readdirSync, readFileSync } from 'node:fs';
import { join, relative } from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { reunirSignaux } from '../server/sources/annulation.js';

test('la réunion s’annule avec la raison du premier signal annulé', () => {
  const a = new AbortController(), b = new AbortController();
  const signal = reunirSignaux([a.signal, undefined, b.signal]);
  assert.equal(signal.aborted, false);
  b.abort(new Error('arrêt'));
  assert.equal(signal.aborted, true);
  assert.equal(signal.reason.message, 'arrêt');
});

test('un signal déjà annulé annule la réunion sans laisser d’écouteur', () => {
  const permanent = new AbortController();
  const signal = reunirSignaux([permanent.signal, AbortSignal.abort(new Error('trop tard'))]);
  assert.equal(signal.reason.message, 'trop tard');
  assert.equal(getEventListeners(permanent.signal, 'abort').length, 0);
});

test('une requête terminée ne reste pas accrochée au signal permanent', () => {
  const permanent = new AbortController();
  for (let i = 0; i < 50; i++) {
    const requete = new AbortController();
    reunirSignaux([requete.signal, permanent.signal]);
    requete.abort();
  }
  assert.equal(getEventListeners(permanent.signal, 'abort').length, 0);
});

// AbortSignal.any retient environ 2 Ko par appel sur Node 22 : le portail s'arrêtait faute de mémoire.
test('le serveur n’emploie plus AbortSignal.any', () => {
  const racine = fileURLToPath(new URL('..', import.meta.url));
  const fautifs = ['server', 'modules', 'distribution'].flatMap((dossier) =>
    readdirSync(join(racine, dossier), { recursive: true, withFileTypes: true })
      .filter((f) => f.isFile() && /\.m?js$/.test(f.name))
      .map((f) => join(f.parentPath, f.name))
      .filter((chemin) => !/[\\/](portail|tests|node_modules)[\\/]/.test(chemin))
      .filter((chemin) => /AbortSignal\.any\(/.test(readFileSync(chemin, 'utf8'))))
    .map((chemin) => relative(racine, chemin));
  assert.deepEqual(fautifs, []);
});
