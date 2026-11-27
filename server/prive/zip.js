// Archive ZIP en flux, sans dépendance : chaque fichier est compressé à la volée (deflate niveau 1) avec un « data descriptor »,
// puis le répertoire central est écrit à la fin. Lue sans problème par macOS, Windows, Linux et les navigateurs.
// Limites volontaires : pas de ZIP64 (fichier de moins de 4 Gio, 65 535 entrées), refus avant l'envoi si dépassées.
import { Readable } from 'node:stream';
import { crc32, createDeflateRaw } from 'node:zlib';

export const LIMITE_FICHIER_ZIP = 0xfffffffe;
export const LIMITE_ENTREES_ZIP = 20000;
export const LIMITE_ARCHIVE_ZIP = 0xfffffffe;

const entier32 = (n) => { const b = Buffer.alloc(4); b.writeUInt32LE(n >>> 0); return b; };
const entier16 = (n) => { const b = Buffer.alloc(2); b.writeUInt16LE(n & 0xffff); return b; };
function heureDos(ms) {
  const d = new Date(Math.max(ms, Date.UTC(1980, 0, 1)));
  return { heure: (d.getHours() << 11) | (d.getMinutes() << 5) | (d.getSeconds() >> 1), date: ((d.getFullYear() - 1980) << 9) | ((d.getMonth() + 1) << 5) | d.getDate() };
}

// Les ouvreurs fournis par Fichiers reparcourent les parents et valident les
// descripteurs. Une seule entrée et son descripteur sont ouverts à la fois.
export async function* fluxZip(entrees, limiteArchive = LIMITE_ARCHIVE_ZIP) {
  if (entrees.length > LIMITE_ENTREES_ZIP) throw new Error('Trop de fichiers pour une archive.');
  const central = [];
  let decalage = 0;
  const ecrire = (b) => {
    decalage += b.length;
    if (decalage > limiteArchive) throw new Error('Archive ZIP trop volumineuse.');
    return b;
  };
  for (const e of entrees) {
    const fh = await e.ouvrir();
    if (!fh) continue;
    let fichier, deflate;
    try {
      const infos = await fh.stat();
      if (!infos.isFile() || infos.size !== e.taille || infos.mtimeMs !== e.modifie || infos.ctimeMs !== e.change || infos.size > LIMITE_FICHIER_ZIP) continue;
      const nom = Buffer.from(e.nom, 'utf8');
      const { heure, date } = heureDos(e.modifie);
      const entete = Buffer.concat([entier32(0x04034b50), entier16(20), entier16(0x0808), entier16(8), entier16(heure), entier16(date),
        entier32(0), entier32(0), entier32(0), entier16(nom.length), entier16(0), nom]);
      const debut = decalage;
      yield ecrire(entete);
      let crc = 0, taille = 0, compresse = 0;
      fichier = e.taille ? fh.createReadStream({ autoClose: false, start: 0, end: e.taille - 1 }) : Readable.from([]);
      deflate = createDeflateRaw({ level: 1 });
      fichier.on('data', (c) => { crc = crc32(c, crc); taille += c.length; });
      fichier.on('error', (err) => deflate.destroy(err));
      fichier.pipe(deflate);
      for await (const bloc of deflate) {
        compresse += bloc.length;
        if (compresse > LIMITE_FICHIER_ZIP) throw new Error('Fichier trop volumineux pour l’archive.');
        yield ecrire(bloc);
      }
      const apres = await fh.stat();
      if (taille !== e.taille || apres.size !== e.taille || apres.mtimeMs !== infos.mtimeMs || apres.ctimeMs !== infos.ctimeMs) {
        throw new Error('Fichier modifié pendant l’archive.');
      }
      yield ecrire(Buffer.concat([entier32(0x08074b50), entier32(crc), entier32(compresse), entier32(taille)]));
      central.push({ nom, heure, date, crc, compresse, taille, debut });
    } finally {
      deflate?.destroy();
      fichier?.destroy();
      await fh.close().catch(() => {});
    }
  }
  const departCentral = decalage;
  for (const c of central) {
    yield ecrire(Buffer.concat([entier32(0x02014b50), entier16(20), entier16(20), entier16(0x0808), entier16(8), entier16(c.heure), entier16(c.date),
      entier32(c.crc), entier32(c.compresse), entier32(c.taille), entier16(c.nom.length), entier16(0), entier16(0), entier16(0), entier16(0), entier32(0), entier32(c.debut), c.nom]));
  }
  const tailleCentral = decalage - departCentral;
  yield ecrire(Buffer.concat([entier32(0x06054b50), entier16(0), entier16(0), entier16(central.length), entier16(central.length), entier32(tailleCentral), entier32(departCentral), entier16(0)]));
}
