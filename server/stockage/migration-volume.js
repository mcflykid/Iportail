import { randomUUID } from 'node:crypto';
import { lstat, mkdir, mkdtemp, open, readFile, readdir, realpath, rename, rm } from 'node:fs/promises';
import { basename, dirname, join, resolve } from 'node:path';
import { DOSSIER_MIGRATION, DOSSIER_V1, emplacementVersionne, GENERATION, lireRangement,
  MARQUEUR_STOCKAGE, VERSION_STOCKAGE } from '../chemins-donnees.js';
import { valider } from '../disposition.js';
import { LIMITE_DISPOSITION, VERSION_PROJECTION } from '../prive/disposition-coffre.js';
import { reserverVolume } from './verrou-volume.js';
import { restaurerVolume, sauvegarderVolume } from './sauvegarde-volume.js';

async function synchroniser(dossier) {
  const fichier = await open(dossier, 'r');
  try { await fichier.sync(); } finally { await fichier.close(); }
}

async function transporter(source, cible) {
  await mkdir(dirname(cible), { recursive: true, mode: 0o700 });
  await rename(source, cible);
}

async function ranger(source, cible, prefixe = '') {
  for (const entree of await readdir(join(source, prefixe), { withFileTypes: true })) {
    const nom = join(prefixe, entree.name);
    // Maison a deux fichiers gérés dans des sous-dossiers distincts. Préserver aussi le reste.
    if (nom === 'maison' && entree.isDirectory()) {
      await ranger(source, cible, nom);
      continue;
    }
    const emplacement = emplacementVersionne(nom);
    await transporter(join(source, nom), join(cible, emplacement ?? join('.inconnus', nom)));
  }
}

async function preparerRacine(volume) {
  const versions = join(volume, DOSSIER_V1);
  const reservation = join(volume, DOSSIER_MIGRATION, 'versions');
  const present = chemin => lstat(chemin).catch(e => { if (e.code !== 'ENOENT') throw e; });
  const droit = await present(reservation);
  if (!droit) {
    if (await present(versions)) throw new Error('Le dossier réservé v1 existe déjà.');
    const fichier = await open(reservation, 'wx', 0o600);
    try { await fichier.sync(); } finally { await fichier.close(); }
    await synchroniser(dirname(reservation));
  } else if (!droit.isFile() || droit.nlink !== 1 || (droit.mode & 0o177)) {
    throw new Error('Réservation des versions invalide.');
  }
  await mkdir(versions, { recursive: true, mode: 0o700 });
  const info = await lstat(versions);
  if (!info.isDirectory() || (info.mode & 0o022) || info.dev !== (await lstat(volume)).dev) {
    throw new Error('Répertoire des versions de stockage invalide.');
  }
  for (const entree of await readdir(versions, { withFileTypes: true })) {
    if (!GENERATION.test(entree.name) || !entree.isDirectory()) throw new Error('Le dossier réservé v1 contient des données inattendues.');
  }
  return versions;
}

async function verifierDisposition(source) {
  const fichier = join(source, 'disposition.json');
  const info = await lstat(fichier).catch(e => { if (e.code !== 'ENOENT') throw e; });
  if (!info) return; // Une installation neuve utilise la disposition embarquée.
  try {
    if (!info.isFile() || info.size > LIMITE_DISPOSITION) throw new Error();
    const disposition = JSON.parse(await readFile(fichier, 'utf8'));
    if (!valider(disposition, { lectureHistorique: true, projectionStockee: disposition.dispositionCoffre === VERSION_PROJECTION }).ok) throw new Error();
  } catch { throw new Error('Disposition source invalide.'); }
}

async function synchroniserArbre(dossier) {
  for (const entree of await readdir(dossier, { withFileTypes: true })) {
    if (entree.isDirectory()) await synchroniserArbre(join(dossier, entree.name));
  }
  await synchroniser(dossier);
}

// Commande hors ligne. L’ancienne image et les outils qui ignorent le verrou doivent être arrêtés.
export async function migrerVolume(options) {
  const archive = options.archiveAuDemarrage ? basename(options.archive) : null;
  if (archive && !(archive.startsWith('avant-v1-') && archive.endsWith('.ipbk') &&
      GENERATION.test(archive.slice(9, -5)))) throw new Error('Référence de sauvegarde invalide.');
  const volume = await realpath(resolve(options.volume));
  const verrou = reserverVolume(volume, true);
  let travail;
  try {
    if (lireRangement(volume)) return false;
    const versions = await preparerRacine(volume);
    const espace = join(volume, DOSSIER_MIGRATION);
    travail = await mkdtemp(join(espace, 'preparation-'));
    const source = join(travail, 'ancien'), candidat = join(travail, 'nouveau');
    // La sauvegarde fait également office de copie vérifiée (WAL et coffre compris).
    await sauvegarderVolume({ ...options, volume, migration: true });
    await restaurerVolume({ ...options, volume: source });
    await verifierDisposition(source);
    await mkdir(candidat, { mode: 0o700 });
    await ranger(source, candidat);
    for (const nom of ['coffre.json', 'disposition.json', 'journal-connexions.sqlite', 'supervision.sqlite',
      'supervision.compteurs.json', 'fichiers-reglages.json', 'fichiers-partages.json', 'maison/allumage.json']) {
      await mkdir(dirname(join(candidat, emplacementVersionne(nom))), { recursive: true, mode: 0o700 });
    }
    const generation = randomUUID();
    await synchroniserArbre(candidat);
    await rename(candidat, join(versions, generation));
    await synchroniser(versions);
    await synchroniser(volume);
    await options.avantPublication?.();
    const marqueur = join(travail, MARQUEUR_STOCKAGE);
    const fichier = await open(marqueur, 'wx', 0o600);
    try {
      await fichier.writeFile(JSON.stringify({ version: VERSION_STOCKAGE, generation, ...(archive && { archive }) }) + '\n');
      await fichier.sync();
    } finally { await fichier.close(); }
    await rename(marqueur, join(volume, MARQUEUR_STOCKAGE));
    await synchroniser(volume);
    return true;
  } finally {
    try { if (travail) await rm(travail, { recursive: true, force: true }); }
    finally { verrou.close(); }
  }
}
