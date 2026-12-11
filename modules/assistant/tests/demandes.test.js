import test from 'node:test';
import assert from 'node:assert/strict';
import { comprendre, executer } from '../portail/demandes.js';

const lampes = [{ id: 'a', nom: 'Salon', etat: 'off' }, { id: 'b', nom: 'Bureau', etat: 'on' },
  { id: 'c', nom: 'Entrée', etat: 'indisponible' }, { id: 'd', nom: 'Chevet', etat: 'on' }, { id: 'e', nom: 'chevet', etat: 'off' }];
const scenes = [{ id: 's', nom: 'Soirée' }];
const maison = { lampes, scenes };

test('demandes : seules les formes connues désignant une cible exacte agissent', () => {
  assert.equal(comprendre('Allume la lampe du salon', maison).lampe.id, 'a');
  assert.equal(comprendre('active la scène soirée', maison).scene.id, 's');
  assert.match(comprendre('allume chevet', maison).message, /Plusieurs/);
  assert.match(comprendre('allume entrée', maison).message, /indisponible/);
  assert.equal(comprendre('tout éteindre', maison).confirmer, true);
  for (const texte of ['salon', 'ouvre la porte', 'redémarre le serveur', 'allume le garage', 'ne pas allume salon', '']) {
    assert.equal(comprendre(texte, maison), null, texte);
  }
  // Un nom d’appareil qui ressemble à un ordre ne déclenche rien.
  assert.equal(comprendre('salon', { lampes: [{ id: 'x', nom: 'tout éteindre', etat: 'on' }] }), null);
});

test('demandes : routes habituelles seulement, annulation partielle signalée', async () => {
  const appels = [];
  let panne = false;
  const api = async (chemin, options) => { appels.push([chemin, options.method, options.corps]); return { ok: !panne }; };
  const retour = await executer(comprendre('allume salon', maison), api);
  assert.deepEqual(appels, [['prive/lumieres/commande', 'POST', { id: 'a', action: 'allumer' }]]);
  assert.equal(await retour.annuler(), 'Annulé.');
  assert.equal(appels[1][2].action, 'eteindre');
  panne = true;
  assert.match(await retour.annuler(), /incomplète/);
  assert.equal((await executer(comprendre('allume salon', maison), api)).annuler, undefined);
});

test('une extinction de groupe peut être annulée pour les seules commandes réussies', async () => {
  const commandes = [];
  const api = async (_, { corps }) => {
    commandes.push(corps);
    return { ok: corps.id !== 'd' };
  };
  const retour = await executer(comprendre('tout éteindre', maison), api);
  assert.match(retour.message, /pas répondu/);
  assert.equal(await retour.annuler(), 'Annulé.');
  assert.deepEqual(commandes.at(-1), { id: 'b', action: 'allumer' });
});
