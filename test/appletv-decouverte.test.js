import { test } from 'node:test';
import assert from 'node:assert/strict';
import { portCompanionAnnonce } from '../server/prive/sources/annonces-lan.js';
import { presenterMetadonnees } from '../server/prive/sources/appletv-metadonnees.js';
import { creerAppleTvCompanion } from '../server/prive/sources/appletv-native.js';
import { acces, simuler } from './appletv-simulation.js';

function srv(service, ttl = 120) {
  const nom = texte => Buffer.concat(texte.split('.').flatMap(m => [Buffer.from([m.length]), Buffer.from(m)]).concat(Buffer.alloc(1)));
  const entete = Buffer.from('000084000000000000000001', 'hex');
  const cible = Buffer.concat([Buffer.from('00000000c001', 'hex'), nom('tele.local')]);
  const rr = Buffer.alloc(10);
  rr.writeUInt16BE(33); rr.writeUInt16BE(1, 2); rr.writeUInt32BE(ttl, 4); rr.writeUInt16BE(cible.length, 8);
  return Buffer.concat([entete, nom(service), rr, cible]);
}
test('le port Bonjour doit appartenir au service Companion annoncé et non expiré', () => {
  const nom = 'tele._companion-link._tcp.local';
  assert.equal(portCompanionAnnonce(srv(nom)), 49153);
  assert.equal(portCompanionAnnonce(srv(nom, 0)), null);
  assert.equal(portCompanionAnnonce(srv('tele._airplay._tcp.local')), null);
  assert.equal(portCompanionAnnonce(srv(nom).subarray(0,-3)), null);
});
test('le port découvert remplace le port périmé sur la même Apple TV pour la lecture et les commandes', async () => {
  const mock = simuler();
  let recherches = 0;
  const source = creerAppleTvCompanion(acces, {
    connecter(config) {
      assert.equal(config.host, acces.APPLETV_ADRESSE);
      assert.equal(config.port, 49153);
      return mock.connecter({...config,port:Number(acces.APPLETV_COMPANION_PORT)});
    },
    decouvrirPort: async () => { recherches++; return 49153; },
  });
  assert.equal((await source.etat()).etat, 'allumee');
  assert.equal(await source.commander('menu'), 200);
  assert.equal(recherches, 1);
});
test('les métadonnées Apple TV exposent uniquement les champs de lecture prévus', () => {
  assert.deepEqual(presenterMetadonnees({titre:'Un film',app:'TV',lecture:'Playing',token:'abc'}),
    [['Lecture','Lecture'],['App','TV'],['Titre','Un film']]);
  assert.deepEqual(presenterMetadonnees({titre:'privé',app:'http://interne.lan/',lecture:'autre'}, ['privé']), []);
});
