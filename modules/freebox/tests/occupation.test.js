import assert from 'node:assert/strict';
import test from 'node:test';
import { creerSuiviOccupation } from '../portail/occupation.js';
import { creerLecteurFreeboxNatif } from '../../../server/prive/sources/freebox-native.js';

test('le suivi suspend le minuteur et attend la réponse avant de programmer le prochain relevé', async () => {
  let visible = true, appels = 0, rendre, date = 100_000;
  const minuteries = new Map(), affichages = [];
  const suivi = creerSuiviOccupation({
    lire: () => { appels++; return new Promise(ok => { rendre = ok; }); },
    visible: () => visible, horloge: () => date,
    programmer: (action, delai) => { assert.equal(delai, 10_000); minuteries.set(appels, action); return appels; },
    annuler: id => minuteries.delete(id),
    publier: cartes => affichages.push(cartes),
  });
  const livrer = async (releve, canal = 36) => {
    rendre({ cartes: [{ numero: 1, bande: '5', canal, releve, bruit: -89, occupation: 0 }] });
    await Promise.resolve();
  };
  suivi.synchroniser();
  suivi.synchroniser();
  assert.equal(appels, 1);
  assert.equal(minuteries.size, 0);
  visible = false;
  suivi.synchroniser();
  await livrer(1);
  assert.equal(minuteries.size, 0);
  assert.equal(affichages.length, 0);
  visible = true;
  suivi.synchroniser();
  await livrer(2);
  assert.deepEqual(affichages.at(-1).get(1).points, [{ date, valeur: 0 }]);
  date += 10_000;
  const [id, action] = minuteries.entries().next().value;
  minuteries.delete(id); action();
  await livrer(2);
  assert.equal(affichages.at(-1).get(1).points.length, 1, 'un relevé en cache ne devient pas un nouveau point');
  visible = false;
  suivi.synchroniser();
  assert.equal(minuteries.size, 0);
  visible = true;
  date += 310_000;
  suivi.synchroniser();
  await livrer(3);
  assert.deepEqual(affichages.at(-1).get(1).points, [{ date, valeur: 0 }]);
  date += 10_000;
  const [idSuivant, actionSuivante] = minuteries.entries().next().value;
  minuteries.delete(idSuivant); actionSuivante();
  await livrer(4, 104);
  assert.deepEqual(affichages.at(-1).get(1).points, [{ date, valeur: 0 }]);
  suivi.fermer();
  assert.equal(minuteries.size, 0);
});

test('deux lectures partagent la requête lente du canal actif et ignorent les radios sans accès', async () => {
  const reponse = result => Response.json({ success: true, result });
  const appels = [];
  let terminer;
  const attente = new Promise(ok => { terminer = ok; });
  const lecteur = creerLecteurFreeboxNatif({ FREEBOX_URL: 'http://127.0.0.1:8899', FREEBOX_APP_TOKEN: 'jeton-fictif' }, async url => {
    const chemin = url.pathname.slice('/api/v8/'.length);
    appels.push(chemin);
    if (chemin === 'login/') return reponse({ challenge: 'essai' });
    if (chemin === 'login/session/') return reponse({ session_token: 'session-fictive' });
    if (chemin === 'wifi/ap/') return reponse([1, 2, 3].map(id => ({
      id, config: { band: '5g' }, status: { state: 'active', primary_channel: 36 },
    })));
    if (chemin === 'wifi/ap/1/channel_usage/') {
      await attente;
      return reponse([
        { channel: 40, band: '5g', noise_level: -99, rx_busy_percent: 67 },
        { channel: 36, band: '5g', noise_level: -89, rx_busy_percent: 0 },
      ]);
    }
    if (chemin === 'wifi/ap/2/channel_usage/') return Response.json({ success: false, error_code: 'insufficient_rights' }, { status: 403 });
    return new Response(null, { status: 404 });
  });
  const premiers = Promise.all([lecteur.lire('wifi-occupation'), lecteur.lire('wifi-occupation')]);
  await new Promise(ok => setImmediate(ok));
  terminer();
  const [a, b] = await premiers;
  assert.deepEqual(a, b);
  const [{ releve, ...carte }] = a.cartes;
  assert.ok(Number.isSafeInteger(releve));
  assert.deepEqual(carte, { numero: 1, bande: '5', canal: 36, bruit: -89, occupation: 0 });
  assert.equal(a.cartes.length, 1);
  for (const id of [1, 2, 3]) assert.equal(appels.filter(p => p === 'wifi/ap/' + id + '/channel_usage/').length, 1);
  assert.ok(appels.every(p => !/stations|scan/.test(p)));
  assert.deepEqual((await lecteur.lire('details')).droits, [], 'le radar optionnel ne signale pas de droit manquant');
});
