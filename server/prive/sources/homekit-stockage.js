import { constants } from 'node:fs';
import { lstat, mkdir, mkdtemp, open, rename, rm, rmdir, writeFile } from 'node:fs/promises';
import { dirname, join, relative, sep } from 'node:path';
import { synchroniserDossier } from '../../stockage/reprise-coffre.js';

const FICHIERS = ['etat.json', 'go2rtc.yaml'];
const MARQUEUR = '.reprise-racine';
const VERSION_REPRISE = '1\n';
const LIMITE = 64 * 1024;
const refus = () => Object.assign(new Error('Stockage HomeKit indisponible.'), { statut: 503 });
const absent = e => { if (e.code !== 'ENOENT') throw e; return null; };

async function dossierSur(racine, dossier, creer = false) {
  let chemin = racine;
  for (const partie of relative(racine, dossier).split(sep)) {
    chemin = join(chemin, partie);
    if (creer) {
      try { await mkdir(chemin, { mode: 0o700 }); }
      catch (e) { if (e.code !== 'EEXIST') throw e; }
    }
    const info = await lstat(chemin).catch(absent);
    if (!info) return false;
    if (!info.isDirectory()) throw refus();
  }
  return true;
}

export async function lireFichierPrive(chemin, proteger = false) {
  const fichier = await open(chemin, constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK).catch(absent);
  if (!fichier) return null;
  try {
    const info = await fichier.stat();
    if (!info.isFile() || info.nlink !== 1 || info.size > LIMITE) throw refus();
    const contenu = Buffer.alloc(info.size + 1);
    let position = 0;
    while (position < contenu.length) {
      const { bytesRead } = await fichier.read(contenu, position, contenu.length - position, position);
      if (!bytesRead) break;
      position += bytesRead;
    }
    const apres = await fichier.stat();
    if (position !== info.size || apres.size !== info.size || apres.ctimeMs !== info.ctimeMs) throw refus();
    if (proteger && (info.mode & 0o7777) !== 0o600) await fichier.chmod(0o600);
    return contenu.subarray(0, position);
  } finally { await fichier.close(); }
}

async function protegerDossier(dossier) {
  const fd = await open(dossier, constants.O_RDONLY | constants.O_DIRECTORY | constants.O_NOFOLLOW);
  try { await fd.chmod(0o700); } finally { await fd.close(); }
}

const lireEtat = (dossier, proteger = false) => Promise.all(FICHIERS.map(nom => lireFichierPrive(join(dossier, nom), proteger)));
const identique = (a, b) => a === null ? b === null : b !== null && a.equals(b);

async function mettreDeCote(dossier, sauvegarde) {
  await protegerDossier(dossier);
  await lireEtat(dossier, true);
  // Un dossier vide ne forme pas une sauvegarde et ne doit pas pouvoir être remplacé par rename.
  try { await rmdir(dossier); }
  catch (e) {
    if (e.code !== 'ENOTEMPTY' && e.code !== 'EEXIST') throw e;
    await rename(dossier, sauvegarde);
    synchroniserDossier(sauvegarde);
  }
}

async function reprendre(racine, dossier, origine) {
  const existe = await dossierSur(racine, dossier);
  const marqueur = existe ? await lireFichierPrive(join(dossier, MARQUEUR), true) : null;
  if (marqueur !== null) {
    if (marqueur.toString() !== VERSION_REPRISE) throw refus();
    return;
  }
  const parent = dirname(dossier);
  const sauvegarde = join(parent, '.homekit-avant-reprise');
  const sauvegardePresente = await dossierSur(racine, sauvegarde);
  const source = await dossierSur(racine, origine) ? await lireEtat(origine) : [];
  if (!source.some(contenu => contenu !== null)) {
    if (sauvegardePresente) throw refus();
    return;
  }
  if (existe && sauvegardePresente) throw refus();

  await dossierSur(racine, parent, true);
  const copie = await mkdtemp(join(parent, '.homekit-reprise-'));
  try {
    await protegerDossier(copie);
    for (const [i, nom] of FICHIERS.entries()) {
      if (source[i] === null) continue;
      await writeFile(join(copie, nom), source[i], { flag: 'wx', mode: 0o600, flush: true });
    }
    const relu = await lireEtat(copie, true);
    const courant = await dossierSur(racine, origine) ? await lireEtat(origine) : [];
    if (courant.length !== source.length || !source.every((contenu, i) => identique(contenu, relu[i]) && identique(contenu, courant[i]))) {
      throw refus();
    }
    await writeFile(join(copie, MARQUEUR), VERSION_REPRISE, { flag: 'wx', mode: 0o600, flush: true });
    synchroniserDossier(join(copie, MARQUEUR));

    // L'ancien exécutable utilisait la racine après la migration v1. Garder la copie rangée d'alors
    // séparément : combiner les listes pourrait rétablir des jumelages révoqués.
    if (existe) await mettreDeCote(dossier, sauvegarde);
    await rename(copie, dossier);
    synchroniserDossier(dossier);
  } finally { await rm(copie, { recursive: true, force: true }); }
}

export async function preparerStockageHomekit(racine, dossier, origine) {
  if (origine) await reprendre(racine, dossier, origine);
  else await mkdir(racine, { recursive: true, mode: 0o700 });
  await dossierSur(racine, dossier, true);
  await protegerDossier(dossier);
}

export async function verifierStockageHomekit(racine, dossier) {
  if (!(await dossierSur(racine, dossier))) throw refus();
}
