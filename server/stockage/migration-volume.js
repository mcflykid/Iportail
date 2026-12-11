import { randomUUID } from 'node:crypto';
import { lstat, mkdir, mkdtemp, open, opendir, readFile, readdir, realpath, rename, rm } from 'node:fs/promises';
import { basename, dirname, join, resolve } from 'node:path';
import { DOSSIER_MIGRATION, DOSSIER_V1, emplacementVersionne, GENERATION, lireRangement,
  MARQUEUR_STOCKAGE, VERSION_STOCKAGE } from '../chemins-donnees.js';
import { valider } from '../disposition.js';
import { LIMITE_DISPOSITION, VERSION_PROJECTION } from '../prive/disposition-coffre.js';
import { reserverVolume } from './verrou-volume.js';
import { copierRangementHistorique, restaurerVolume, sauvegarderVolume } from './sauvegarde-volume.js';
import { montagesSousVolume, verifierArbreConfine } from './confinement-volume.js';
import { estPreparationAutomatique, PREFIXE_PREPARATION } from './preparation-volume.js';
import { lireSourcePrivee } from './reprise-coffre.js';

const PLAN = 'publication.json';
const present = chemin => lstat(chemin).catch(e => { if (e.code !== 'ENOENT') throw e; });
const identite = async chemin => String((await lstat(chemin, { bigint: true })).ino);

async function synchroniser(dossier) {
  const fichier = await open(dossier, 'r');
  try { await fichier.sync(); } finally { await fichier.close(); }
}

async function ecrireEtat(fichier, etat) {
  const sortie = await open(fichier, 'wx', 0o600);
  try {
    await sortie.writeFile(JSON.stringify(etat) + '\n');
    await sortie.sync();
  } finally { await sortie.close(); }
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
  if (montagesSousVolume(volume).has(versions)) throw new Error('Répertoire des versions de stockage invalide.');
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

async function publierRangement(volume, travail, { versions, archive, sauvegarde, avantPublication, generation = randomUUID() }) {
  const source = join(travail, 'ancien'), candidat = join(travail, 'nouveau');
  await verifierDisposition(source);
  await mkdir(candidat, { mode: 0o700 });
  await ranger(source, candidat);
  for (const nom of ['coffre.json', 'disposition.json', 'journal-connexions.sqlite', 'supervision.sqlite',
    'supervision.compteurs.json', 'fichiers-reglages.json', 'fichiers-partages.json', 'maison/allumage.json']) {
    await mkdir(dirname(join(candidat, emplacementVersionne(nom))), { recursive: true, mode: 0o700 });
  }
  await synchroniserArbre(candidat);
  if (sauvegarde) await synchroniserArbre(sauvegarde);
  const marqueur = join(travail, MARQUEUR_STOCKAGE);
  if (sauvegarde) {
    // Lier durablement les copies à cette préparation avant de les déplacer.
    const plan = join(travail, PLAN);
    await ecrireEtat(plan + '.tmp', { sauvegarde: await identite(sauvegarde), candidat: await identite(candidat) });
    await rename(plan + '.tmp', plan);
    await synchroniser(travail);
    await rename(sauvegarde, join(volume, DOSSIER_MIGRATION, 'avant-v1-' + generation));
    await synchroniser(join(volume, DOSSIER_MIGRATION));
  } else await ecrireEtat(marqueur, { version: VERSION_STOCKAGE, generation, ...(archive && { archive }) });
  await rename(candidat, join(versions, generation));
  await synchroniser(versions);
  await synchroniser(volume);
  await avantPublication?.();
  await rename(marqueur, join(volume, MARQUEUR_STOCKAGE));
  await synchroniser(volume);
  return true;
}

function lirePlanPublication(travail) {
  const contenu = lireSourcePrivee(travail, join(travail, PLAN), 256);
  if (!contenu) return null;
  const plan = JSON.parse(contenu);
  for (const inode of [plan?.sauvegarde, plan?.candidat]) {
    if (typeof inode !== 'string' || !/^\d+$/.test(inode)) throw new Error('Plan de publication invalide.');
  }
  return plan;
}

async function recupererPlace(volume, espace) {
  const { dev } = await lstat(volume);
  const versions = join(volume, DOSSIER_V1);
  const montages = montagesSousVolume(volume);
  const repVersions = await present(versions);
  const versionsConfinees = repVersions?.isDirectory() && repVersions.dev === dev && !montages.has(versions);
  let nettoye = false;
  for await (const entree of await opendir(espace)) {
    const generation = entree.name.slice(PREFIXE_PREPARATION.length);
    if (!entree.name.startsWith(PREFIXE_PREPARATION) || !GENERATION.test(generation)) continue;
    const travail = join(espace, entree.name);
    if (!entree.isDirectory() || ((await lstat(travail)).mode & 0o077)) continue;
    if (!estPreparationAutomatique(volume, generation)) continue;
    const cibles = [];
    try {
      verifierArbreConfine(travail, dev, montages);
      const plan = lirePlanPublication(travail);
      if (plan) {
        const deplacements = [[join(espace, 'avant-v1-' + generation), plan.sauvegarde]];
        if (versionsConfinees) deplacements.push([join(versions, generation), plan.candidat]);
        for (const [chemin, inode] of deplacements) {
          if (!(await present(chemin))?.isDirectory() || await identite(chemin) !== inode) continue;
          verifierArbreConfine(chemin, dev, montages);
          cibles.push(chemin);
        }
      }
    } catch { continue; }
    for (const chemin of cibles) {
      await rm(chemin, { recursive: true });
      await synchroniser(dirname(chemin));
    }
    await rm(travail, { recursive: true });
    await synchroniser(espace);
    nettoye = true;
  }
  return nettoye;
}

async function preparerRangement(volume, espace, options) {
  const generation = randomUUID();
  const travail = join(espace, PREFIXE_PREPARATION + generation);
  await mkdir(travail, { mode: 0o700 });
  let publie = false;
  try {
    await ecrireEtat(join(travail, MARQUEUR_STOCKAGE), { version: VERSION_STOCKAGE, generation, automatique: true });
    await synchroniser(travail);
    await synchroniser(espace);
    const sauvegarde = join(travail, 'sauvegarde');
    await copierRangementHistorique(volume, travail, sauvegarde, join(travail, 'ancien'), options);
    const versions = await preparerRacine(volume);
    publie = await publierRangement(volume, travail, { versions, sauvegarde, generation, avantPublication: options.avantPublication });
    return publie;
  } finally {
    if (publie || !(await present(join(travail, PLAN)))) await rm(travail, { recursive: true, force: true });
  }
}

// Le démarrage garde le verrou exclusif jusqu’à la fin des écritures de reprise en cas de repli.
export async function migrerVolumeAuDemarrage(volume, { env = {}, statfs, avantPublication } = {}) {
  if (lireRangement(volume)) return false;
  const racine = await realpath(resolve(volume));
  const espace = join(racine, DOSSIER_MIGRATION);
  let historique = false;
  for await (const entree of await opendir(racine)) {
    if (entree.name === DOSSIER_MIGRATION) continue;
    historique = true;
    break;
  }
  if (!historique) return false;
  try {
    return await preparerRangement(racine, espace, { env, statfs, avantPublication });
  } catch (e) {
    if (e.code !== 'ENOSPC' || lireRangement(racine) || !await recupererPlace(racine, espace)) throw e;
    return await preparerRangement(racine, espace, { env, statfs, avantPublication });
  }
}

// Commande hors ligne. L’ancienne image et les outils qui ignorent le verrou doivent être arrêtés.
export async function migrerVolume(options) {
  const archive = options.archiveAuDemarrage ? basename(options.archive) : null;
  if (archive && !(archive.startsWith('avant-v1-') && archive.endsWith('.ipbk') &&
      GENERATION.test(archive.slice(9, -5)))) throw new Error('Référence de sauvegarde invalide.');
  const verrou = reserverVolume(options.volume, true);
  let travail;
  try {
    const volume = await realpath(resolve(options.volume));
    if (lireRangement(volume)) return false;
    const versions = await preparerRacine(volume);
    const espace = join(volume, DOSSIER_MIGRATION);
    travail = await mkdtemp(join(espace, 'preparation-'));
    // La sauvegarde fait également office de copie vérifiée (WAL et coffre compris).
    await sauvegarderVolume({ ...options, volume, migration: true });
    await restaurerVolume({ ...options, volume: join(travail, 'ancien') });
    return await publierRangement(volume, travail, { versions, archive, avantPublication: options.avantPublication });
  } finally {
    try { if (travail) await rm(travail, { recursive: true, force: true }); }
    finally { verrou.close(); }
  }
}
