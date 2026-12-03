import {
  createCipheriv, createDecipheriv, createPrivateKey, createPublicKey,
  diffieHellman, generateKeyPairSync, hkdfSync, sign, verify,
} from 'node:crypto';

const erreur = () => new Error('Appairage Apple TV refusé');
const PREFIXE_ED25519 = '302a300506032b6570032100';
const PREFIXE_X25519 = '302a300506032b656e032100';
const PREFIXE_GRAINE_ED25519 = '302e020100300506032b657004220420';
const cleDer = (prefixe, octets) => Buffer.concat([Buffer.from(prefixe, 'hex'), octets]);
const clePublique = (prefixe, octets) => createPublicKey({ key: cleDer(prefixe, octets), format: 'der', type: 'spki' });

export function lireIdentifiants(texte) {
  if (typeof texte !== 'string' || texte.length > 646) throw erreur();
  const champs = texte.split(':');
  if (champs.length !== 4 || champs.slice(0, 2).some((v) => !/^[0-9a-f]{64}$/i.test(v)) ||
      champs.slice(2).some((v) => !/^(?:[0-9a-f]{2}){1,128}$/i.test(v))) throw erreur();
  const [publique, privee, appareil, client] = champs.map((v) => Buffer.from(v, 'hex'));
  return { publique, privee, appareil, client };
}

export function tlv(champs) {
  const morceaux = [];
  for (const [type, octets] of champs) {
    if (octets.length > 255) throw erreur();
    morceaux.push(Buffer.from([type, octets.length]), octets);
  }
  return Buffer.concat(morceaux);
}

export function lireTlv(octets) {
  // Les champs utilisés par Pair Verify tiennent chacun dans un seul TLV.
  if (!Buffer.isBuffer(octets) || octets.length > 1024) throw erreur();
  const champs = new Map();
  for (let i = 0; i < octets.length;) {
    if (i + 2 > octets.length) throw erreur();
    const type = octets[i++], longueur = octets[i++];
    if (i + longueur > octets.length || champs.has(type)) throw erreur();
    champs.set(type, octets.subarray(i, i + longueur));
    i += longueur;
  }
  return champs;
}

export function chiffrer(cle, nonce, clair, aad = Buffer.alloc(0)) {
  const chiffre = createCipheriv('chacha20-poly1305', cle, nonce, { authTagLength: 16 });
  chiffre.setAAD(aad);
  return Buffer.concat([chiffre.update(clair), chiffre.final(), chiffre.getAuthTag()]);
}

export function dechiffrer(cle, nonce, contenu, aad = Buffer.alloc(0)) {
  if (contenu.length < 16) throw erreur();
  const chiffre = createDecipheriv('chacha20-poly1305', cle, nonce, { authTagLength: 16 });
  chiffre.setAAD(aad);
  chiffre.setAuthTag(contenu.subarray(-16));
  return Buffer.concat([chiffre.update(contenu.subarray(0, -16)), chiffre.final()]);
}

export const deriverCle = (partage, sel, usage) => Buffer.from(hkdfSync('sha512', partage, sel, usage, 32));
const nonceHap = (nom) => Buffer.concat([Buffer.alloc(4), Buffer.from(nom, 'ascii')]);

function reponseHap(reponse, sequence) {
  const champs = lireTlv(reponse._pd);
  const recu = champs.get(6);
  if (champs.has(7) || recu?.length !== 1 || recu[0] !== sequence) throw erreur();
  return champs;
}

export async function verifierAppairage(echanger, identifiants) {
  const { privateKey, publicKey } = generateKeyPairSync('x25519');
  const publique = publicKey.export({ format: 'der', type: 'spki' }).subarray(-32);
  const m2 = reponseHap(await echanger(5, { _pd: tlv([[6, Buffer.from([1])], [3, publique]]), _auTy: 4 }), 2);
  const pair = m2.get(3), contenu = m2.get(5);
  if (pair?.length !== 32 || !contenu) throw erreur();
  const partage = diffieHellman({ privateKey, publicKey: clePublique(PREFIXE_X25519, pair) });
  const cle = deriverCle(partage, 'Pair-Verify-Encrypt-Salt', 'Pair-Verify-Encrypt-Info');
  const preuve = lireTlv(dechiffrer(cle, nonceHap('PV-Msg02'), contenu));
  const appareil = preuve.get(1), signature = preuve.get(10);
  if (!appareil?.equals(identifiants.appareil) || signature?.length !== 64 ||
      !verify(null, Buffer.concat([pair, appareil, publique]), clePublique(PREFIXE_ED25519, identifiants.publique), signature)) throw erreur();

  const graine = createPrivateKey({ key: cleDer(PREFIXE_GRAINE_ED25519, identifiants.privee), format: 'der', type: 'pkcs8' });
  const donnees = Buffer.concat([publique, identifiants.client, pair]);
  const client = tlv([[1, identifiants.client], [10, sign(null, donnees, graine)]]);
  const chiffre = chiffrer(cle, nonceHap('PV-Msg03'), client);
  reponseHap(await echanger(6, { _pd: tlv([[6, Buffer.from([3])], [5, chiffre]]) }), 4);
  return { envoi: deriverCle(partage, '', 'ClientEncrypt-main'), reception: deriverCle(partage, '', 'ServerEncrypt-main') };
}
