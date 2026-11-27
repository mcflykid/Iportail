import { test } from 'node:test';
import assert from 'node:assert/strict';
import { creerCommandesLampe } from '../web/public/maison-commandes.js';

test('une lampe fusionne les bascules pendant une requête et garde le dernier état désiré', async () => {
  const appels = [];
  const premiere = Promise.withResolvers();
  const file = creerCommandesLampe({ etat: 'off' }, (action, valeur) => {
    appels.push([action, valeur]);
    return appels.length === 1 ? premiere.promise : true;
  });
  const allumer = file.ajouter('allumer');
  const eteindre = file.ajouter('eteindre');
  const rallumer = file.ajouter('allumer');
  assert.equal(file.etat().etat, 'on');
  assert.equal(file.enCours(), true);
  assert.deepEqual(appels, [['allumer', undefined]]);
  assert.equal(await eteindre, null);
  premiere.resolve(true);
  assert.deepEqual(await Promise.all([allumer, rallumer]), [true, true]);
  assert.deepEqual(appels, [['allumer', undefined]]);
  assert.equal(file.enCours(), false);
});

test('un échec restaure la valeur confirmée et préserve les intentions suivantes', async () => {
  const premiere = Promise.withResolvers();
  const appels = [];
  const file = creerCommandesLampe({ etat: 'on', luminosite: 10 }, (action, valeur) => {
    appels.push([action, valeur]);
    return appels.length === 1 ? premiere.promise : false;
  });
  const premier = file.ajouter('luminosite', 20);
  const dernier = file.ajouter('luminosite', 60);
  assert.equal(file.etat().luminosite, 60);
  assert.equal(file.synchroniser({ etat: 'off' }), false);
  premiere.resolve(true);
  assert.deepEqual(await Promise.all([premier, dernier]), [true, false]);
  assert.deepEqual(appels, [['luminosite', 20], ['luminosite', 60]]);
  assert.equal(file.etat().luminosite, 20);
});

test('les crans successifs sont affichés immédiatement et envoyés après la pause', async () => {
  const appels = [];
  const file = creerCommandesLampe({ luminosite: 10 }, (action, valeur) => appels.push([action, valeur]));
  const premier = file.ajouter('luminosite', 50, 35);
  const dernier = file.ajouter('luminosite', 70, 35);
  assert.equal(file.etat().luminosite, 70);
  assert.deepEqual(appels, []);
  assert.equal(await premier, null);
  assert.equal(await dernier, true);
  assert.deepEqual(appels, [['luminosite', 70]]);
});

test('le dernier ordre est envoyé si le premier a échoué, même si l’état local paraît déjà correct', async () => {
  const premiere = Promise.withResolvers();
  const appels = [];
  const file = creerCommandesLampe({ etat: 'off' }, (action) => {
    appels.push(action);
    return appels.length === 1 ? premiere.promise : true;
  });
  const allumer = file.ajouter('allumer');
  const eteindre = file.ajouter('eteindre');
  premiere.reject(new Error('réponse perdue'));
  assert.deepEqual(await Promise.all([allumer, eteindre]), [false, true]);
  assert.deepEqual(appels, ['allumer', 'eteindre']);
  assert.equal(file.etat().etat, 'off');
});

test('un accusé de commande attend la première observation postérieure même si elle contredit la demande', async () => {
  const file = creerCommandesLampe({ etat: 'off', observeLe: 10 }, async () => ({ termineLe: 20 }));
  assert.equal(await file.ajouter('allumer'), true);
  assert.equal(file.etat().etat, 'on');
  assert.equal(file.synchroniser({ etat: 'off', observeLe: 19 }), false);
  assert.equal(file.synchroniser({ etat: 'off', observeLe: 21 }), true);
  assert.equal(file.etat().etat, 'off');
});

test('l’optimisme expire huit secondes après l’ordre même si le POST est toujours en cours', async (t) => {
  t.mock.timers.enable({ apis: ['setTimeout', 'Date'] });
  const reponse = Promise.withResolvers();
  const file = creerCommandesLampe({ etat: 'off', observeLe: 10 }, () => reponse.promise);
  const commande = file.ajouter('allumer');
  assert.equal(file.etat().etat, 'on');
  t.mock.timers.tick(8000);
  assert.equal(file.etat().etat, 'off');
  reponse.resolve({ termineLe: 20 });
  assert.equal(await commande, true);
  assert.equal(file.etat().etat, 'off');
});

test('un état cloud affiché devient indisponible à son échéance entre deux rafraîchissements', (t) => {
  t.mock.timers.enable({ apis: ['setTimeout', 'Date'] });
  let maj = 0;
  const file = creerCommandesLampe({ etat: 'on', validiteMs: 300 }, () => false, () => maj++);
  assert.equal(file.etat().etat, 'on');
  t.mock.timers.tick(300);
  assert.equal(file.etat().etat, 'indisponible');
  assert.equal(maj, 1);
});
