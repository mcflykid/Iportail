import test from 'node:test';
import assert from 'node:assert/strict';
import { projeterLectureDocker } from '../../../server/docker-proxy.js';
import { creerFichesConteneurs } from '../../../server/prive/sources/docker.js';

test('le code numérique de sortie arrive dans la fiche après un arrêt, sans les journaux', async () => {
  const nom = 'service-fictif';
  for (const [etat, code, attendu] of [['exited', 137, 137], ['restarting', 1, 1], ['dead', 0, 0],
    ['running', 0, undefined], ['exited', 'valeur-fictive', undefined], ['exited', 256, undefined]]) {
    const fiches = creerFichesConteneurs('/proxy/fictif', async ({ path }) => {
      if (path === '/containers/json?all=true') return [{ Names: ['/' + nom], State: etat }];
      if (path === '/images/json') return [];
      assert.equal(path, '/containers/' + nom + '/json');
      const projection = projeterLectureDocker(path, { Name: '/' + nom, State: { Status: etat, ExitCode: code, Error: 'valeur-fictive' } });
      assert.doesNotMatch(JSON.stringify(projection), /valeur-fictive/);
      return projection;
    });
    assert.equal((await fiches.detail(nom)).codeSortie, attendu);
  }
});
