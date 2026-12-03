import { createHash } from 'node:crypto';
import { closeSync, constants, fstatSync, fsyncSync, lstatSync, openSync, readSync, unlinkSync } from 'node:fs';
import { dirname, isAbsolute, join, relative } from 'node:path';

const empreinte = contenu => createHash('sha256').update(contenu).digest('hex');
const memeFichier = (a, b) => a.dev === b.dev && a.ino === b.ino && a.size === b.size && a.nlink === b.nlink &&
  a.mtimeNs === b.mtimeNs && a.ctimeNs === b.ctimeNs;

function lireSource(dossier, fichier, limite) {
  const local = relative(dossier, fichier);
  const composants = local.split('/');
  if (isAbsolute(local) || !local || composants.includes('..')) throw new Error('Source privée invalide.');
  let chemin = dossier, fd;
  try {
    for (const composant of composants.slice(0, -1)) {
      chemin = join(chemin, composant);
      if (!lstatSync(chemin).isDirectory()) throw new Error();
    }
    fd = openSync(fichier, constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK);
    const info = fstatSync(fd, { bigint: true });
    if (!info.isFile() || info.nlink !== 1n || info.size === 0n || info.size > BigInt(limite)) throw new Error();
    const contenu = Buffer.alloc(Number(info.size));
    let position = 0;
    while (position < contenu.length) {
      const lu = readSync(fd, contenu, position, contenu.length - position, null);
      if (!lu) throw new Error();
      position += lu;
    }
    if (!memeFichier(info, fstatSync(fd, { bigint: true }))) throw new Error();
    return { contenu, info };
  } catch (e) {
    if (e.code === 'ENOENT') return null;
    throw new Error('Source privée invalide.');
  } finally { if (fd !== undefined) closeSync(fd); }
}

export function lireSourcePrivee(dossier, fichier, limite) {
  return lireSource(dossier, fichier, limite)?.contenu;
}

export function preparerSourcePrivee(dossier, fichier, limite) {
  const initial = lireSource(dossier, fichier, limite);
  if (!initial) return null;
  return {
    contenu: initial.contenu,
    verifier() {
      const courant = lireSource(dossier, fichier, limite);
      if (!courant || !memeFichier(initial.info, courant.info) ||
          empreinte(courant.contenu) !== empreinte(initial.contenu)) throw new Error('Source privée modifiée.');
      courant.contenu.fill(0);
      if (!memeFichier(initial.info, lstatSync(fichier, { bigint: true }))) throw new Error('Source privée modifiée.');
    },
  };
}

export function synchroniserDossier(fichier) {
  const fd = openSync(dirname(fichier), constants.O_RDONLY | constants.O_DIRECTORY | constants.O_NOFOLLOW);
  try { fsyncSync(fd); } finally { closeSync(fd); }
}

// Pendant cette opération l'appelant détient le verrou exclusif du volume.
export function reprendreFichierDansCoffre({ dossier, fichier, fichierCoffre, ouvrirCoffre, nom, limite, valider, encoder }) {
  const initial = preparerSourcePrivee(dossier, fichier, limite);
  if (!initial) return false;
  const { contenu } = initial;
  try {
    if (!valider(contenu)) throw new Error('Source privée invalide.');
    const origine = contenu.toString('base64');
    const valeur = encoder ? encoder(contenu) : origine;
    const coffre = ouvrirCoffre();
    const avant = coffre.lire(nom);
    if (avant !== undefined && avant !== valeur && avant !== origine) throw new Error('Conflit avec le coffre.');
    if (avant !== valeur) coffre.ecrire(nom, valeur);
    const relu = ouvrirCoffre().lire(nom);
    if (relu !== valeur) {
      throw new Error('Empreinte du coffre différente.');
    }
    synchroniserDossier(fichierCoffre);
    initial.verifier();
    unlinkSync(fichier);
    synchroniserDossier(fichier);
    return true;
  } finally { contenu.fill(0); }
}
