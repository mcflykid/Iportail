import { test } from 'node:test';
import assert from 'node:assert/strict';
import { Duplex } from 'node:stream';
import { encoderOpack, decoderOpack } from '../server/prive/sources/appletv-opack.js';
import { chiffrer, dechiffrer, lireIdentifiants, tlv, lireTlv } from '../server/prive/sources/appletv-hap.js';
import { avecSessionCompanion } from '../server/prive/sources/appletv-companion.js';
import { creerAppleTvCompanion } from '../server/prive/sources/appletv-native.js';
import { acces, simuler } from './appletv-simulation.js';


test('OPACK lit et écrit les vecteurs pyatv, y compris les références', () => {
  for (const [valeur, hex] of [
    [0x1ffffff, '32ffffff01'],
    [[1, 'test', false], 'd309447465737402'],
    [['abc', 'abc'], 'd243616263a0'],
    [Buffer.alloc(256, 0x61), '920001' + '61'.repeat(256)],
  ]) {
    const octets = Buffer.from(hex, 'hex');
    assert.deepEqual(decoderOpack(octets), valeur);
    assert.deepEqual(encoderOpack(valeur), octets);
  }
  for (const hex of ['a0', 'e14161', 'df04', '610561', '0809', 'e2416108416109', 'd1'.repeat(30) + '04']) {
    assert.throws(() => decoderOpack(Buffer.from(hex, 'hex')));
  }
});

test('ChaCha20-Poly1305 suit le vecteur RFC 8439 §2.8.2 et rejette un tag altéré', () => {
  const cle = Buffer.from('808182838485868788898a8b8c8d8e8f909192939495969798999a9b9c9d9e9f', 'hex');
  const nonce = Buffer.from('070000004041424344454647', 'hex');
  const aad = Buffer.from('50515253c0c1c2c3c4c5c6c7', 'hex');
  const clair = Buffer.from("Ladies and Gentlemen of the class of '99: If I could offer you only one tip for the future, sunscreen would be it.");
  const chiffre = chiffrer(cle, nonce, clair, aad);
  assert.equal(chiffre.toString('hex'), 'd31a8d34648e60db7b86afbc53ef7ec2a4aded51296e08fea9e2b5a736ee62d63dbea45e8ca9671282fafb69da92728b1a71de0a9e060b2905d6a5b67ecd3b3692ddbd7f2d778b8c9803aee328091b58fab324e4fad675945585808b4831d7bc3ff4def08e4b7a9de576d26586cec64b61161ae10b594f09e26a7e902ecbd0600691');
  assert.deepEqual(dechiffrer(cle, nonce, chiffre, aad), clair);
  chiffre[chiffre.length - 1] ^= 1;
  assert.throws(() => dechiffrer(cle, nonce, chiffre, aad));
});

test('TLV de Pair Verify et format des identifiants', () => {
  const octets = Buffer.from('0601010320' + 'ab'.repeat(32), 'hex');
  assert.deepEqual(tlv([[6, Buffer.from([1])], [3, Buffer.alloc(32, 0xab)]]), octets);
  assert.deepEqual(lireTlv(octets).get(3), Buffer.alloc(32, 0xab));
  assert.throws(() => lireTlv(Buffer.from('060101060101', 'hex')));
  assert.throws(() => lireTlv(Buffer.from('030401', 'hex')));
  const chaines = ['ab'.repeat(32), 'cd'.repeat(32), '4142', '4344'];
  assert.equal(lireIdentifiants(chaines.join(':')).appareil.toString(), 'AB');
  assert.throws(() => lireIdentifiants([...chaines.slice(0, 3), 'fg'].join(':')));
});

test('Companion authentifie, lit la veille et transmet les touches dans une session chiffrée', async () => {
  const { connecter, commandes } = simuler({ etatNonPrisEnCharge: true, etatPousse: 1 });
  let maintenant = 0;
  const source = creerAppleTvCompanion(acces, { connecter, decouvrirPort: async () => null, horloge: () => maintenant });
  const lecture = source.lire();
  assert.equal(source.lire(), lecture, 'une lecture réseau partagée');
  assert.deepEqual(await lecture, { etat: 'veille', telecommande: true, volume: true });
  assert.equal(await source.commander('constructor'), 400);
  assert.equal(await source.commander('lecture-pause'), 200);
  maintenant = 499;
  assert.equal(await source.commander('haut'), 429);
  maintenant = 500;
  assert.equal(await source.commander('volume-plus'), 200);
  assert.deepEqual(commandes.filter(([nom]) => nom === '_hidC').map(([, c]) => c), [
    { _hBtS: 1, _hidC: 14 }, { _hBtS: 2, _hidC: 14 }, { _hBtS: 1, _hidC: 8 }, { _hBtS: 2, _hidC: 8 },
  ]);
});

test('une réponse falsifiée, un refus M4 ou une trame excessive bloquent les commandes', async () => {
  for (const options of [{ rejeterM4: true }, { mauvaiseSignature: true }, { longueurExcessive: true }]) {
    const { connecter, commandes } = simuler(options);
    const source = creerAppleTvCompanion(acces, { connecter, decouvrirPort: async () => null });
    await assert.rejects(source.lire(), /indisponible/);
    assert.equal(await source.commander('menu'), 503);
    assert.deepEqual(commandes, []);
  }
});

test('sans état annoncé la réponse reste inconnue et le volume est désactivé', async () => {
  const { connecter, commandes } = simuler({ etatNonPrisEnCharge: true, volume: false });
  const source = creerAppleTvCompanion(acces, { connecter, decouvrirPort: async () => null });
  assert.deepEqual(await source.lire(), { etat: 'inconnu', telecommande: true, volume: false });
  assert.equal(await source.commander('volume-moins'), 409);
  assert.equal(commandes.some(([nom]) => nom === '_hidC'), false);
});

test('seules une adresse LAN littérale et une configuration complète ouvrent une connexion', async () => {
  const connecter = () => assert.fail('aucune connexion');
  for (const APPLETV_ADRESSE of ['exemple.local', '127.0.0.1', '169.254.169.254', '192.168.1.2:99', '8.8.8.8']) {
    const source = creerAppleTvCompanion({ ...acces, APPLETV_ADRESSE }, { connecter, decouvrirPort: async () => null });
    assert.equal(source.lire(), null);
    assert.equal(await source.commander('menu'), 503);
  }
});

test('une session qui ne répond pas ferme la socket à son délai total', async () => {
  const socket = new Duplex({ read() {}, write(contenu, encodage, finir) { finir(); } });
  await assert.rejects(avecSessionCompanion({
    host: acces.APPLETV_ADRESSE, port: 49152, family: 4, identifiants: lireIdentifiants(acces.APPLETV_COMPANION_CREDENTIALS),
  }, () => socket, () => assert.fail('Session non authentifiée'), 25), /indisponible/);
  assert.equal(socket.destroyed, true);
});
