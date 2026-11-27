// Sous-ensemble de plist binaire utilisé par le service clavier RTI de Companion.
const signature = Buffer.from('bplist00');
const invalide = () => new Error('Archive clavier invalide');

export function identifiantClavier(archive) {
  if (!Buffer.isBuffer(archive) || archive.length < 40 || !archive.subarray(0, 8).equals(signature)) return null;
  try {
    const pied = archive.length - 32;
    const largeurOffset = archive[pied + 6], largeurRef = archive[pied + 7];
    const nombre = Number(archive.readBigUInt64BE(pied + 8));
    const racine = Number(archive.readBigUInt64BE(pied + 16));
    const table = Number(archive.readBigUInt64BE(pied + 24));
    if (!nombre || nombre > 1024 || table < 8 || ![1, 2, 4].includes(largeurOffset) ||
        ![1, 2, 4].includes(largeurRef) || table + nombre * largeurOffset !== pied) return null;

    function objet(index) {
      if (index >= nombre) throw invalide();
      const pos = archive.readUIntBE(table + index * largeurOffset, largeurOffset);
      if (pos < 8 || pos >= table) throw invalide();
      const type = archive[pos] >> 4;
      let taille = archive[pos] & 15, debut = pos + 1;
      if (taille === 15 && type !== 8) {
        const marqueur = archive[debut++];
        if (marqueur < 0x10 || marqueur > 0x12) throw invalide();
        const largeur = 2 ** (marqueur & 15);
        taille = archive.readUIntBE(debut, largeur);
        debut += largeur;
      }
      const octets = type === 13 ? taille * largeurRef * 2 : type === 10 ? taille * largeurRef
        : type === 8 ? taille + 1 : taille;
      if (debut + octets > table) throw invalide();
      return { type, taille, debut };
    }

    function champ(index, cle) {
      const { type, taille, debut } = objet(index);
      if (type !== 13) throw invalide();
      for (let i = 0; i < taille; i++) {
        const k = objet(archive.readUIntBE(debut + i * largeurRef, largeurRef));
        if (k.type === 5 && archive.toString('ascii', k.debut, k.debut + k.taille) === cle) {
          return archive.readUIntBE(debut + (taille + i) * largeurRef, largeurRef);
        }
      }
      throw invalide();
    }

    const objets = objet(champ(racine, '$objects'));
    function suivre(index) {
      const v = objet(index);
      if (v.type !== 8) return index;
      if (v.taille > 3 || objets.type !== 10) throw invalide();
      const uid = archive.readUIntBE(v.debut, v.taille + 1);
      if (uid >= objets.taille) throw invalide();
      return archive.readUIntBE(objets.debut + uid * largeurRef, largeurRef);
    }
    let uuid = suivre(champ(champ(racine, '$top'), 'sessionUUID'));
    if (objet(uuid).type === 13) uuid = suivre(champ(uuid, 'NS.uuidbytes'));
    const { type, taille, debut } = objet(uuid);
    return type === 4 && taille === 16 ? archive.subarray(debut, debut + taille) : null;
  } catch { return null; }
}

const uid = (index) => ({ uid: index });
const classe = (nom) => ({ $classname: nom, $classes: [nom, 'NSObject'] });

export function archiveInsertion(uuid, texte) {
  const objets = [];
  const prefixe = (type, taille) => taille < 15 ? Buffer.from([type | taille]) : Buffer.from([type | 15, 0x10, taille]);

  function ajouter(valeur) {
    const index = objets.length;
    objets.push(null); // Réserver l’index avant de créer les références enfants.
    let contenu;
    if (typeof valeur === 'string') {
      const ascii = /^[\x00-\x7f]*$/.test(valeur);
      const octets = ascii ? Buffer.from(valeur) : Buffer.from(valeur, 'utf16le').swap16();
      contenu = Buffer.concat([prefixe(ascii ? 0x50 : 0x60, valeur.length), octets]);
    } else if (Buffer.isBuffer(valeur)) {
      contenu = Buffer.concat([prefixe(0x40, valeur.length), valeur]);
    } else if (typeof valeur === 'number') {
      contenu = Buffer.alloc(5);
      contenu[0] = 0x12;
      contenu.writeUInt32BE(valeur, 1);
    } else if (Object.hasOwn(valeur, 'uid')) {
      contenu = Buffer.from([0x80, valeur.uid]);
    } else if (Array.isArray(valeur)) {
      contenu = Buffer.concat([prefixe(0xa0, valeur.length), Buffer.from(valeur.map(ajouter))]);
    } else {
      const cles = Object.keys(valeur);
      contenu = Buffer.concat([prefixe(0xd0, cles.length), Buffer.from(cles.map(ajouter)), Buffer.from(cles.map((cle) => ajouter(valeur[cle])))]);
    }
    objets[index] = contenu;
    return index;
  }

  ajouter({
    $archiver: 'RTIKeyedArchiver', $version: 100000, $top: { textOperations: uid(1) },
    $objects: ['$null', { $class: uid(2), targetSessionUUID: uid(3), keyboardOutput: uid(5) },
      classe('RTITextOperations'), { $class: uid(4), 'NS.uuidbytes': uuid }, classe('NSUUID'),
      { $class: uid(6), insertionText: uid(7) }, classe('TIKeyboardOutput'), texte],
  });
  const table = Buffer.alloc(objets.length * 2);
  let offset = signature.length;
  for (const [i, octets] of objets.entries()) {
    table.writeUInt16BE(offset, i * 2);
    offset += octets.length;
  }
  const pied = Buffer.alloc(32);
  pied[6] = 2;
  pied[7] = 1;
  pied.writeBigUInt64BE(BigInt(objets.length), 8);
  pied.writeBigUInt64BE(BigInt(offset), 24);
  return Buffer.concat([signature, ...objets, table, pied]);
}
