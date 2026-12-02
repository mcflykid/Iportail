import assert from 'node:assert/strict';
import test from 'node:test';
import { ControleCommandes } from '../commandes.mjs';

test('la dissociation invalide les tickets émis et les préparations en vol', async () => {
  const session = 'a'.repeat(64);
  const etat = { imprimante: 'b'.repeat(32), tache: 7, phase: 'en_cours', luA: 1000 };
  let lecture = async () => etat;
  const controle = new ControleCommandes({
    actif: true, horloge: () => 1000, lireEtat: () => lecture(),
    transmettre: async () => assert.fail('L’ancien ticket ne peut pas émettre de commande.'),
  });
  const { jeton } = await controle.preparer('pause', session);
  const retard = Promise.withResolvers();
  lecture = () => retard.promise;
  const preparation = controle.preparer('pause', session);
  controle.invalider();
  retard.resolve(etat);
  await assert.rejects(preparation, { code: 'confirmation_invalide' });
  await assert.rejects(controle.executer(jeton, session, 'PAUSE'), { code: 'confirmation_invalide' });
});
