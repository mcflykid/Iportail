import assert from 'node:assert/strict';
import { encoderOpack, decoderOpack } from '../server/prive/sources/appletv-opack.js';
import { tlv, lireTlv } from '../server/prive/sources/appletv-hap.js';
import { Duplex } from 'node:stream';
import { createCipheriv, createDecipheriv, createPublicKey, diffieHellman, generateKeyPairSync, hkdfSync, sign, verify } from 'node:crypto';

const appareil = generateKeyPairSync('ed25519');
const client = generateKeyPairSync('ed25519');
const brut = (cle, type = 'spki') => cle.export({ format: 'der', type }).subarray(-32);
const identifiantAppareil = Buffer.from('tv-simulee'), identifiantClient = Buffer.from('portail-simule');
export const acces = {
  APPLETV_ADRESSE: '192.168.99.31', APPLETV_COMPANION_PORT: '49152',
  APPLETV_COMPANION_CREDENTIALS: [brut(appareil.publicKey), brut(client.privateKey, 'pkcs8'), identifiantAppareil, identifiantClient]
    .map((b) => b.toString('hex')).join(':'),
};

// Le faux appareil contrôle séparément les signatures, le compteur des trames, leurs en-têtes et les commandes.
export function simuler({ rejeterM4 = false, mauvaiseSignature = false, longueurExcessive = false, etatNonPrisEnCharge = false, etatPousse = null, volume = true, clavier = false } = {}) {
  const commandes = [];
  const connecter = (options) => {
    assert.deepEqual(options, { host: acces.APPLETV_ADRESSE, port: 49152, family: 4 });
    let etape = 0, partage, pair, cle, compteurClient = 0, compteurServeur = 0;
    const session = generateKeyPairSync('x25519');
    const publique = brut(session.publicKey);
    const hkdf = (sel, label) => Buffer.from(hkdfSync('sha512', partage, sel, label, 32));
    const nonce = (n) => {
      const tampon = Buffer.alloc(12);
      tampon.writeUInt32LE(n);
      return tampon;
    };
    function chiffrerTrame(cle, nonce, clair, aad) {
      const c = createCipheriv('chacha20-poly1305', cle, nonce, { authTagLength: 16 });
      if (aad) c.setAAD(aad);
      return Buffer.concat([c.update(clair), c.final(), c.getAuthTag()]);
    }
    function dechiffrerTrame(cle, nonce, chiffre, aad) {
      const d = createDecipheriv('chacha20-poly1305', cle, nonce, { authTagLength: 16 });
      if (aad) d.setAAD(aad);
      d.setAuthTag(chiffre.subarray(-16));
      return Buffer.concat([d.update(chiffre.subarray(0, -16)), d.final()]);
    }
    function repondre(socket, type, message, chiffre = false) {
      const corps = encoderOpack(message);
      const entete = Buffer.from([type, 0, 0, 0]);
      entete.writeUIntBE(corps.length + (chiffre ? 16 : 0), 1, 3);
      if (longueurExcessive) entete.writeUIntBE(2 ** 20, 1, 3);
      // Force la fragmentation de l’en-tête et envoie parfois plusieurs trames ensemble.
      socket.push(entete.subarray(0, 2));
      socket.push(entete.subarray(2));
      socket.push(chiffre ? chiffrerTrame(hkdf('', 'ServerEncrypt-main'), nonce(compteurServeur++), corps, entete) : corps);
    }
    return new Duplex({
      read() {},
      write(trame, _, fin) {
        try {
          const entete = trame.subarray(0, 4), type = entete[0];
          assert.equal(entete.readUIntBE(1, 3), trame.length - 4);
          if (etape === 0) {
            assert.equal(type, 5);
            const m1 = decoderOpack(trame.subarray(4));
            assert.equal(m1._auTy, 4);
            pair = lireTlv(m1._pd).get(3);
            const key = Buffer.concat([Buffer.from('302a300506032b656e032100', 'hex'), pair]);
            partage = diffieHellman({ privateKey: session.privateKey, publicKey: createPublicKey({ key, format: 'der', type: 'spki' }) });
            cle = hkdf('Pair-Verify-Encrypt-Salt', 'Pair-Verify-Encrypt-Info');
            const donnees = Buffer.concat([publique, identifiantAppareil, pair]);
            const signature = sign(null, donnees, appareil.privateKey);
            if (mauvaiseSignature) signature[0] ^= 1;
            const preuve = tlv([[1, identifiantAppareil], [10, signature]]);
            const m2 = chiffrerTrame(cle, Buffer.from('\0\0\0\0PV-Msg02'), preuve);
            repondre(this, 6, { _pd: tlv([[6, Buffer.from([2])], [3, publique], [5, m2]]) });
          } else if (etape === 1) {
            assert.equal(type, 6);
            const m3 = lireTlv(decoderOpack(trame.subarray(4))._pd);
            const preuve = lireTlv(dechiffrerTrame(cle, Buffer.from('\0\0\0\0PV-Msg03'), m3.get(5)));
            assert.deepEqual(preuve.get(1), identifiantClient);
            assert.ok(verify(null, Buffer.concat([pair, identifiantClient, publique]), client.publicKey, preuve.get(10)));
            const m4 = [[6, Buffer.from([4])]];
            if (rejeterM4) m4.push([7, Buffer.from([2])]);
            repondre(this, 6, { _pd: tlv(m4) });
          } else {
            assert.equal(type, 8);
            const m = decoderOpack(dechiffrerTrame(hkdf('', 'ClientEncrypt-main'), nonce(compteurClient++), trame.subarray(4), entete));
            if (m._t === 1) {
              if (m._i === '_tiC') {
                assert.equal(clavier, true);
                commandes.push([m._i, m._c]);
              } else {
                assert.equal(m._i, '_interest');
                repondre(this, 8, { _t: 1, _i: '_iMC', _c: { _mcF: volume ? 0x100 : 0 } }, true);
                if (etatPousse) repondre(this, 8, { _t: 1, _i: 'TVSystemStatus', _c: { state: etatPousse } }, true);
              }
            } else {
              commandes.push([m._i, { ...m._c }]);
              const reponse = { _t: 3, _x: m._x, _c: {} };
              // Vecteur plist binaire généré par plistlib avec un UUID de 16 octets indexés.
              if (m._i === '_tiStart' && clavier) reponse._c._tiD = Buffer.from('YnBsaXN0MDDUAQIDBAUGCQxZJGFyY2hpdmVyWCRvYmplY3RzVCR0b3BYJHZlcnNpb25fEBBSVElLZXllZEFyY2hpdmVyogcIVSRudWxsTxAQAAECAwQFBgcICQoLDA0OD9EKC1tzZXNzaW9uVVVJRIABEgABhqAIERskKTJFSE5hZHByAAAAAAAAAQEAAAAAAAAADQAAAAAAAAAAAAAAAAAAAHc=', 'base64');
              if (m._i === '_sessionStart') reponse._c = { _sid: 1234 };
              if (m._i === 'FetchAttentionState') {
                if (etatNonPrisEnCharge) reponse._em = 'No request handler';
                else reponse._c = { state: 3 };
              }
              repondre(this, 8, reponse, true);
            }
          }
          etape++;
          fin();
        } catch (e) { fin(e); }
      },
    });
  };
  return { connecter, commandes, decouvrirPort: async () => null };
}
