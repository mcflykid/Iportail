// #692 : un échec passager de lecture du lecteur vidéo ne doit pas rester en mémoire.
import assert from 'node:assert/strict';
import test from 'node:test';
import { sdkAgora } from '../camera-agora.mjs';

test('un échec de lecture du SDK n’est pas gardé : le nouvel essai relit la copie', async () => {
  let lectures = 0;
  const echec = () => { lectures++; return Promise.reject(new Error('lecture fictive interrompue')); };
  await assert.rejects(sdkAgora(echec), /lecture fictive interrompue/);
  const contenu = Buffer.from('// SDK fictif');
  const reussite = () => { lectures++; return Promise.resolve(contenu); };
  assert.equal(await sdkAgora(reussite), contenu);
  // Une copie valide est ensuite servie sans nouvelle lecture.
  assert.equal(await sdkAgora(echec), contenu);
  assert.equal(lectures, 2);
});
