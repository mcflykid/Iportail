import { createCipheriv, createDecipheriv, randomBytes } from 'node:crypto';

const SIGNATURE = Buffer.from('IPBK\x01');
const TAILLE_ENTETE = SIGNATURE.length + 12;
const TAILLE_TAG = 16;
export const MAX_OCTETS = 16 * 1024 ** 3;
export const MAX_MANIFESTE = 2 * 1024 ** 2;
export const MAX_ENTREES = 4096;

export function erreur(code, message) {
  return Object.assign(new Error(message), { code });
}

const invalide = () => erreur('ARCHIVE', 'Archive invalide ou clé de sauvegarde incorrecte.');

async function lireExact(fichier, taille, position) {
  const tampon = Buffer.alloc(taille);
  let lus = 0;
  while (lus < taille) {
    const { bytesRead } = await fichier.read(tampon, lus, taille - lus, position + lus);
    if (!bytesRead) throw invalide();
    lus += bytesRead;
  }
  return tampon;
}

export async function* chiffrer(cle, blocs) {
  const iv = randomBytes(12);
  const entete = Buffer.concat([SIGNATURE, iv]);
  const chiffre = createCipheriv('aes-256-gcm', cle, iv);
  chiffre.setAAD(entete);
  yield entete;
  for await (const bloc of blocs) yield chiffre.update(bloc);
  yield chiffre.final();
  yield chiffre.getAuthTag();
}

export async function lireArchive(fichier, taille, cle) {
  if (taille < TAILLE_ENTETE + TAILLE_TAG + 4 || taille > MAX_OCTETS + MAX_MANIFESTE + 256 * 1024) throw invalide();
  const entete = await lireExact(fichier, TAILLE_ENTETE, 0);
  if (!entete.subarray(0, SIGNATURE.length).equals(SIGNATURE)) throw invalide();
  const fin = taille - TAILLE_TAG;
  const tag = await lireExact(fichier, TAILLE_TAG, fin);
  const dechiffre = createDecipheriv('aes-256-gcm', cle, entete.subarray(SIGNATURE.length));
  dechiffre.setAAD(entete);
  dechiffre.setAuthTag(tag);
  async function* blocs() {
    const flux = fichier.createReadStream({ start: TAILLE_ENTETE, end: fin - 1, autoClose: false });
    for await (const bloc of flux) yield dechiffre.update(bloc);
    try { dechiffre.final(); } catch { throw invalide(); }
  }

  const suite = blocs();
  let restant = Buffer.alloc(0);
  async function* lire(n) {
    while (n > 0) {
      if (!restant.length) {
        const suivant = await suite.next();
        if (suivant.done) throw invalide();
        restant = suivant.value;
      }
      const pris = Math.min(n, restant.length);
      yield restant.subarray(0, pris);
      restant = restant.subarray(pris);
      n -= pris;
    }
  }
  async function tampon(n) {
    const morceaux = [];
    for await (const bloc of lire(n)) morceaux.push(bloc);
    return Buffer.concat(morceaux, n);
  }
  return {
    lire, tampon, tailleClaire: fin - TAILLE_ENTETE,
    async verifier() {
      if (restant.length || !(await suite.next()).done) throw invalide();
    },
    fermer: () => suite.return(),
  };
}
