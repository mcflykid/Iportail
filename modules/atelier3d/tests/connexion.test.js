// Ligne de synthèse de la connexion (Réglages) : un état partiel n’est jamais présenté comme un diagnostic.
import assert from 'node:assert/strict';
import test from 'node:test';
import { resumerConnexion } from '../portail/connexion.js';

test('la ligne de connexion ne conclut que sur des étapes connues', () => {
  const bonne = { compte: 'session_obtenue', certificats: 'charges' };
  assert.equal(resumerConnexion(null), 'Connexion : état indisponible');
  assert.equal(resumerConnexion({ mqtt: 'mqtt_connexion' }), 'Connexion : non vérifiée');
  assert.equal(resumerConnexion({ connexion: bonne, mqtt: 'mqtt_connecte' }), 'Connexion : bonne');
  assert.equal(resumerConnexion({ connexion: { compte: 'refuse' }, mqtt: 'mqtt_connecte' }), 'Connexion : compte Anycubic à vérifier');
  assert.equal(resumerConnexion({ connexion: bonne, mqtt: 'mqtt_refuse' }), 'Connexion : à vérifier (connexion ou abonnement refusé)');
  assert.equal(resumerConnexion({ connexion: bonne }), 'Connexion : à vérifier (suivi en direct non connecté)');
});
