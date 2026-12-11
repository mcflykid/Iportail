import test from 'node:test';
import assert from 'node:assert/strict';
import { cibleReglage, definirContributionsReglages, reglagesCorrespondants, REGLAGES_RECHERCHABLES } from '../web/public/recherche-reglages.js';
import { appLiee, definirContributionsNotifications } from '../web/public/notifications-apps.js';

test('la recherche de Réglages consomme les contributions autorisées par le serveur', () => {
  definirContributionsReglages([{ module: 'airvpn', id: 'compte', titre: 'AirVPN', motsCles: ['vpn', 'tunnel', 'clé', 'téléchargements'], portee: 'privee', entree: 'airvpn', cible: 'reglages' }]);
  const [resultat] = reglagesCorrespondants('téléchargements', { session: true, privees: true });
  assert.equal(resultat.module, 'airvpn');
  assert.equal(resultat.section, 'airvpn');
  assert.equal(resultat.label, 'AirVPN');
  assert.deepEqual(cibleReglage(resultat), { type: 'reglages', section: 'airvpn', sous: null });
  assert.deepEqual(reglagesCorrespondants('téléchargements', { session: true, privees: false }), []);
  definirContributionsReglages([Object.assign(Object.create({ id: 'herite' }), {
    module: 'airvpn', titre: 'Herite', motsCles: ['abonnement'], portee: 'privee', entree: 'airvpn',
  })]);
  assert.deepEqual(reglagesCorrespondants('herite', { session: true }), []);
  assert.deepEqual(cibleReglage(REGLAGES_RECHERCHABLES.find(({ section }) => section === 'reseau')),
    { type: 'reglages', section: 'reseau', sous: null }, 'Freebox conserve son ancienne rubrique de destination');
  definirContributionsReglages([]);
});

test('le centre de notifications ouvre la destination déclarée du module actif', () => {
  definirContributionsNotifications({ freebox: { wifi: { destination: 'freebox' } } });
  assert.equal(appLiee({ type: 'wifi' }), 'freebox');
  assert.equal(appLiee({ type: 'freebox' }), 'freebox', 'les anciens types gardent leur destination');
  definirContributionsNotifications(Object.assign(Object.create({ wifi: { destination: 'airvpn' } }), {}));
  assert.equal(appLiee({ type: 'wifi' }), undefined, 'une contribution héritée est ignorée');
  definirContributionsNotifications({ });
});
