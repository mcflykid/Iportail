// #692 : un échec passager de lecture du lecteur vidéo ne doit pas rester en mémoire.
import assert from 'node:assert/strict';
import test from 'node:test';
import { projeterEtapesCamera, projeterEchec, sdkAgora } from '../camera-agora.mjs';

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

test('la projection de l’échec ne laisse sortir que des identifiants connus', () => {
  const echec = projeterEchec({ raison: 'transport_non_pris_en_charge', secret: 'jeton-fictif',
    diagnostic: [{ id: 'demande', etat: 'ok', jeton: 'jeton-fictif' }, { id: 'texte-libre', etat: 'ok' },
      { id: 'session', etat: 'inconnu' }] });
  assert.deepEqual(echec, { raison: 'transport_non_pris_en_charge', diagnostic: [{ id: 'demande', etat: 'ok' }] });
  assert.equal(projeterEchec({ raison: 'texte du Cloud' }).raison, 'reponse_inattendue');
  assert.equal(projeterEchec(undefined).raison, 'reponse_inattendue');
  assert.deepEqual(projeterEchec({ raison: 'identifiants_absents' }).diagnostic, []);
  assert.equal(projeterEtapesCamera('x'), null);
  assert.ok(!JSON.stringify(echec).includes('jeton-fictif'));
});
