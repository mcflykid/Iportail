// OPACK Companion : les références sont locales à une trame.
export const LIMITE_OPACK = 64 * 1024;
const utf8 = new TextDecoder('utf-8', { fatal: true, ignoreBOM: true });
const erreur = () => new Error('Message OPACK invalide');

function entier(octets) {
  const valeur = octets.length === 8 ? octets.readBigUInt64LE() : BigInt(octets.readUIntLE(0, octets.length));
  return valeur <= BigInt(Number.MAX_SAFE_INTEGER) ? Number(valeur) : valeur;
}

export function encoderOpack(valeur) {
  const morceaux = [], references = new Map();
  let taille = 0;
  function ajouter(octets) {
    taille += octets.length;
    if (taille > LIMITE_OPACK) throw erreur();
    morceaux.push(octets);
  }
  function ecrire(element, profondeur) {
    if (profondeur > 24) throw erreur();
    if (element === null || typeof element === 'boolean') {
      return ajouter(Buffer.from([element === null ? 4 : element ? 1 : 2]));
    }
    if (Array.isArray(element) || (element && typeof element === 'object' && !Buffer.isBuffer(element))) {
      const liste = Array.isArray(element);
      const enfants = liste ? element : Object.entries(element);
      ajouter(Buffer.from([(liste ? 0xd0 : 0xe0) + Math.min(enfants.length, 15)]));
      for (const enfant of enfants) {
        if (liste) ecrire(enfant, profondeur + 1);
        else {
          ecrire(enfant[0], profondeur + 1);
          ecrire(enfant[1], profondeur + 1);
        }
      }
      if (enfants.length >= 15) ajouter(Buffer.from([3]));
      return;
    }
    let octets;
    if (typeof element === 'string' || Buffer.isBuffer(element)) {
      const chaine = typeof element === 'string';
      const contenu = chaine ? Buffer.from(element) : element;
      const n = contenu.length;
      if (n > 65535) throw erreur();
      const largeur = n <= 32 ? 0 : n <= 255 ? 1 : 2;
      const entete = Buffer.alloc(1 + largeur);
      entete[0] = largeur ? (chaine ? 0x60 : 0x90) + largeur
        : (chaine ? 0x40 : 0x70) + n;
      if (largeur) entete.writeUIntLE(n, 1, largeur);
      octets = Buffer.concat([entete, contenu]);
    } else if (typeof element === 'bigint' || Number.isSafeInteger(element)) {
      const n = BigInt(element);
      if (n < 0n || n > 0xffffffffffffffffn) throw erreur();
      if (n < 40n) return ajouter(Buffer.from([8 + Number(n)]));
      const indice = n <= 255n ? 0 : n <= 65535n ? 1 : n <= 0xffffffffn ? 2 : 3;
      const largeur = 2 ** indice;
      octets = Buffer.alloc(1 + largeur);
      octets[0] = 0x30 + indice;
      if (largeur === 8) octets.writeBigUInt64LE(n, 1);
      else octets.writeUIntLE(Number(n), 1, largeur);
    } else if (Number.isFinite(element)) {
      octets = Buffer.alloc(9);
      octets[0] = 0x36;
      octets.writeDoubleLE(element, 1);
    } else throw erreur();

    // Les scalaires vides ont un seul octet et ne prennent pas de place dans la table.
    if (octets.length === 1) return ajouter(octets);
    const cle = octets.toString('hex');
    const indice = references.get(cle);
    if (indice === undefined) {
      references.set(cle, references.size);
      ajouter(octets);
    } else if (indice < 33) ajouter(Buffer.from([0xa0 + indice]));
    else if (indice <= 255) ajouter(Buffer.from([0xc1, indice]));
    else {
      const ref = Buffer.from([0xc2, 0, 0]);
      ref.writeUInt16LE(indice, 1);
      ajouter(ref);
    }
  }
  ecrire(valeur, 0);
  return Buffer.concat(morceaux, taille);
}

export function decoderOpack(octets) {
  if (!Buffer.isBuffer(octets) || octets.length > LIMITE_OPACK) throw erreur();
  let position = 0, elements = 0;
  const references = [], connus = new Set();
  function lire(taille) {
    if (!Number.isSafeInteger(taille) || taille < 0 || taille > octets.length - position) throw erreur();
    const debut = position;
    position += taille;
    return octets.subarray(debut, position);
  }
  function reference(indice) {
    if (!Number.isSafeInteger(indice) || indice >= references.length) throw erreur();
    return references[indice];
  }
  function lireElement(profondeur) {
    if (profondeur > 24 || ++elements > 8192) throw erreur();
    const debut = position;
    const type = lire(1)[0];
    if (type === 1 || type === 2) return type === 1;
    if (type === 4) return null;
    if (type >= 8 && type <= 0x2f) return type - 8;
    if (type >= 0xa0 && type <= 0xc0) return reference(type - 0xa0);
    if (type >= 0xc1 && type <= 0xc4) return reference(entier(lire(type - 0xc0)));
    if (type >= 0xd0 && type <= 0xef) {
      const liste = type < 0xe0;
      const resultat = liste ? [] : {};
      const nombre = type & 15;
      for (let i = 0; nombre === 15 ? octets[position] !== 3 : i < nombre; i++) {
        const element = lireElement(profondeur + 1);
        if (liste) resultat.push(element);
        else {
          if (typeof element !== 'string' || Object.hasOwn(resultat, element)) throw erreur();
          Object.defineProperty(resultat, element, { value: lireElement(profondeur + 1), enumerable: true });
        }
      }
      if (nombre === 15) lire(1);
      return resultat;
    }
    let valeur;
    if (type === 5) valeur = lire(16);
    else if (type === 6) valeur = entier(lire(8));
    else if (type >= 0x30 && type <= 0x33) valeur = entier(lire(2 ** (type - 0x30)));
    else if (type === 0x35) valeur = lire(4).readFloatLE();
    else if (type === 0x36) valeur = lire(8).readDoubleLE();
    else if (type >= 0x40 && type <= 0x64) {
      valeur = utf8.decode(lire(type <= 0x60 ? type - 0x40 : entier(lire(type - 0x60))));
    } else if (type >= 0x70 && type <= 0x94) {
      valeur = lire(type <= 0x90 ? type - 0x70 : entier(lire(2 ** (type - 0x91))));
    } else throw erreur();
    if (position - debut > 1) {
      const cle = Buffer.isBuffer(valeur) ? type === 5 ? 'uuid:' + valeur.toString('hex') : 'b:' + valeur.toString('hex')
        : typeof valeur + ':' + valeur;
      if (!connus.has(cle)) {
        connus.add(cle);
        references.push(valeur);
      }
    }
    return valeur;
  }
  const valeur = lireElement(0);
  if (position !== octets.length) throw erreur();
  return valeur;
}
