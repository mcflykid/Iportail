import { createHash } from 'node:crypto';
import { constants, createWriteStream } from 'node:fs';
import { link, lstat, mkdir, mkdtemp, open, opendir, realpath, rename, rm, rmdir, statfs as lireStatfs, utimes } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, isAbsolute, join, relative, resolve, sep } from 'node:path';
import { Readable } from 'node:stream';
import { pipeline } from 'node:stream/promises';
import { pathToFileURL } from 'node:url';
import * as sqlite from 'node:sqlite';
import { cheminsDonnees, DOSSIER_MIGRATION, DOSSIER_V1 } from '../chemins-donnees.js';
import { creerCoffre } from '../prive/coffre.js';
import { chiffrer, erreur, lireArchive, MAX_ENTREES, MAX_MANIFESTE, MAX_OCTETS } from './archive-volume.js';
import { montagesSousVolume } from './confinement-volume.js';

export const IMAGE = /^sha256:[a-f0-9]{64}$/;
const MAGIE_SQLITE = Buffer.from('SQLite format 3\0');
const MARGE = 1024 ** 2;
// Deux fichiers Fichiers de 4 Mio sont encodés dans le coffre, puis chiffrés et encodés ensemble.
const LIMITE_COFFRE_SAUVEGARDE = 24 * 1024 ** 2;
const present = chemin => lstat(chemin).catch(e => { if (e.code !== 'ENOENT') throw e; });
const identique = (a, b) => ['dev', 'ino', 'size', 'mtimeMs', 'ctimeMs'].every(cle => a[cle] === b[cle]);
const cheminValide = nom => typeof nom === 'string' && Buffer.byteLength(nom) <= 512 &&
  !/[\\\u0000-\u001f\u007f]/.test(nom) &&
  nom.split('/').length <= 32 && nom.split('/').every(partie => partie && partie !== '.' && partie !== '..');
const cheminInterdit = () => erreur('CHEMIN', 'Chemin, lien ou type de fichier incompatible avec une copie confinée.');
const volumeModifie = () => erreur('VOLUME', 'Le volume a changé pendant la copie. Arrêtez toutes les écritures et réessayez.');
const archiveInvalide = () => erreur('ARCHIVE', 'Archive invalide ou clé de sauvegarde incorrecte.');

function contient(parent, enfant) {
  const relatif = relative(parent, enfant);
  return relatif === '' || (relatif !== '..' && !relatif.startsWith('..' + sep) && !isAbsolute(relatif));
}

async function dossierReel(chemin, protege = false) {
  const info = await lstat(chemin);
  if (!info.isDirectory() || await realpath(chemin) !== chemin || (protege && (info.mode & 0o022))) throw cheminInterdit();
  return info;
}

async function ouvrirFichier(chemin, prive = false) {
  if (await realpath(dirname(chemin)) !== dirname(chemin)) throw cheminInterdit();
  const fichier = await open(chemin, constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK);
  try {
    const info = await fichier.stat();
    if (!info.isFile() || info.nlink !== 1 || (prive && (info.mode & 0o177))) throw cheminInterdit();
    return { fichier, info };
  } catch (e) {
    await fichier.close();
    throw e;
  }
}

async function cleProtegee(chemin, min, max = min) {
  const { fichier, info } = await ouvrirFichier(chemin, true);
  try {
    if (info.size < min || info.size > max) throw erreur('CLE', 'Format de clé incorrect.');
    const tampon = Buffer.alloc(info.size);
    for (let position = 0; position < tampon.length;) {
      const { bytesRead } = await fichier.read(tampon, position, tampon.length - position, position);
      if (!bytesRead) throw erreur('CLE', 'Format de clé incorrect.');
      position += bytesRead;
    }
    if (!identique(info, await fichier.stat())) throw erreur('CLE', 'La clé a changé pendant sa lecture.');
    return tampon;
  } finally { await fichier.close(); }
}

async function verifierCoffre(volume, { cleCoffre, travail, entree, cleDirecte }) {
  const { coffre, coffreCle } = cheminsDonnees(volume);
  const info = travail ? entree?.info : await present(coffre);
  if (!info && !cleCoffre) return;
  try {
    const cle = cleDirecte ?? (await cleProtegee(cleCoffre ?? coffreCle, 64, 66)).toString('utf8').trim();
    if (!/^[a-f0-9]{64}$/i.test(cle)) throw new Error();
    if (!info) return;
    if (!info.isFile() || info.size > LIMITE_COFFRE_SAUVEGARDE) throw new Error();
    // L’ouverture du coffre réutilise la clé déjà lue et n’accède qu’à une copie privée.
    if (travail) await ecrire(cheminsDonnees(travail).coffre, blocsFichier(entree));
    creerCoffre({ dossier: travail ?? volume, env: { COFFRE_CLE: cle }, lectureStricte: true });
  } catch (e) {
    if (e.code === 'ENOSPC' || e.code === 'VOLUME') throw e;
    throw erreur('COFFRE', 'Le coffre ne peut pas être ouvert avec sa clé d’origine.');
  }
}

async function cheminsOperation({ volume, archive, cle, cleCoffre, image }) {
  if (!IMAGE.test(image)) throw erreur('IMAGE', 'Identifiant immuable de l’image requis.');
  volume = resolve(volume);
  archive = resolve(archive);
  cle = resolve(cle);
  cleCoffre = cleCoffre ? resolve(cleCoffre) : null;
  if ([archive, cle, cleCoffre].filter(Boolean).some(chemin => contient(volume, chemin)) ||
      contient(dirname(archive), cle) || (cleCoffre && contient(dirname(archive), cleCoffre))) throw cheminInterdit();
  await dossierReel(dirname(archive), true);
  const materiel = await cleProtegee(cle, 32);
  return { volume, archive, cleCoffre, materiel, image };
}

async function espace(dossier, octets, statfs, entrees = 0) {
  const { bavail, bsize } = await statfs(dossier);
  if (Number(bavail) * Number(bsize) < octets + entrees * Number(bsize) + MARGE) {
    throw erreur('ENOSPC', 'Espace insuffisant pour la copie.');
  }
}

async function inventaire(volume, migration = false) {
  const racine = await dossierReel(volume, true);
  if (montagesSousVolume(volume).size) throw cheminInterdit();
  const entrees = new Map();
  let total = 0;
  async function visiter(dossier, prefixe = '') {
    for await (const entree of await opendir(dossier)) {
      const nom = prefixe + entree.name;
      if (!prefixe && (nom === DOSSIER_MIGRATION || (migration && nom === DOSSIER_V1))) continue;
      if (!cheminValide(nom) || entrees.size >= MAX_ENTREES) throw cheminInterdit();
      const chemin = join(volume, nom), info = await lstat(chemin);
      if (info.dev !== racine.dev || !(info.isDirectory() || (info.isFile() && info.nlink === 1))) throw cheminInterdit();
      if (info.isFile()) total += info.size;
      if (total > MAX_OCTETS) throw erreur('LIMITE', 'Volume trop volumineux pour cet outil.');
      entrees.set(nom, { nom, chemin, info });
      if (info.isDirectory()) {
        await dossierReel(chemin, true);
        await visiter(chemin, nom + '/');
      }
    }
  }
  await visiter(volume);
  return { entrees, total };
}

async function* blocsFichier(entree) {
  const { chemin, info: avant } = entree;
  const { fichier, info } = await ouvrirFichier(chemin);
  try {
    if (!identique(avant, info)) throw volumeModifie();
    if (info.size) {
      for await (const bloc of fichier.createReadStream({ autoClose: false, end: info.size - 1 })) yield bloc;
    }
    if (!identique(info, await fichier.stat())) throw volumeModifie();
  } finally { await fichier.close(); }
}

async function signatureSqlite({ chemin, info }) {
  if (info.size < MAGIE_SQLITE.length) return false;
  const { fichier } = await ouvrirFichier(chemin);
  try {
    const tampon = Buffer.alloc(MAGIE_SQLITE.length);
    await fichier.read(tampon, 0, tampon.length, 0);
    return tampon.equals(MAGIE_SQLITE);
  } finally { await fichier.close(); }
}

function verifierSqlite(fichier) {
  // La copie est autonome. SQLite ne doit créer aucun WAL ou SHM pendant son contrôle.
  const uri = pathToFileURL(fichier);
  uri.searchParams.set('immutable', '1');
  const db = new sqlite.DatabaseSync(uri.href, { readOnly: true });
  try {
    const resultat = db.prepare('PRAGMA integrity_check(1)').get();
    if (resultat?.integrity_check !== 'ok') throw erreur('SQLITE', 'Une base SQLite est incohérente.');
  } finally { db.close(); }
}

async function empreinte(blocs) {
  const hash = createHash('sha256');
  for await (const bloc of blocs) hash.update(bloc);
  return hash.digest();
}

async function ecrire(chemin, blocs) {
  await pipeline(Readable.from(blocs), createWriteStream(chemin, { flags: 'wx', mode: 0o600 }));
  await synchroniser(chemin);
}

async function synchroniser(chemin) {
  const fichier = await open(chemin, 'r');
  try { await fichier.sync(); } finally { await fichier.close(); }
}

async function preparerBases(volume, entrees, travail, statfs) {
  const connus = cheminsDonnees(volume);
  const bases = new Set([connus.supervision, connus.journalConnexions, connus.actualitesBase].map(p => relative(volume, p)));
  const suffixes = ['-wal', '-journal', '-shm'];
  for (const [nom, entree] of entrees) {
    if (entree.info.isFile() && await signatureSqlite(entree)) bases.add(nom);
  }
  const copies = new Map();
  for (const nom of bases) {
    const principale = entrees.get(nom);
    const annexes = suffixes.map(suffixe => entrees.get(nom + suffixe)).filter(Boolean);
    if (!principale && !annexes.length) continue;
    if (!principale?.info.isFile() || !(await signatureSqlite(principale)) || annexes.some(e => !e.info.isFile())) throw erreur('SQLITE', 'Fichiers SQLite incomplets.');
    await espace(travail, 2 * [principale, ...annexes].reduce((s, e) => s + e.info.size, 0), statfs);
    const base = join(travail, 'source-' + copies.size);
    for (const entree of [principale, ...annexes]) {
      const suffixe = entree.nom.slice(nom.length);
      if (suffixe !== '-shm') await ecrire(base + suffixe, blocsFichier(entree));
    }
    const cible = base + '.copie';
    try {
      const db = new sqlite.DatabaseSync(base);
      try {
        const prive = await open(cible, 'wx', 0o600);
        await prive.close();
        await sqlite.backup(db, cible);
      } finally { db.close(); }
      verifierSqlite(cible);
    } catch (e) {
      if (e.errcode === 13 || e.code === 'ENOSPC') throw erreur('ENOSPC', 'Espace insuffisant pour la copie SQLite.');
      throw erreur('SQLITE', 'Impossible de produire une copie SQLite intègre.');
    }
    copies.set(nom, { chemin: cible, info: await lstat(cible) });
    for (const suffixe of ['', ...suffixes]) await rm(base + suffixe, { force: true });
  }
  return { copies, auxiliaires: new Set([...bases].flatMap(nom => suffixes.map(suffixe => nom + suffixe))) };
}

function verifierInventaire(initial, actuel) {
  if (actuel.size !== initial.size ||
      [...initial].some(([nom, entree]) => !actuel.has(nom) || !identique(entree.info, actuel.get(nom).info))) throw volumeModifie();
}

// Copie locale du rangement historique, conservée avec les mêmes protections que le volume.
// Les bases sont rendues autonomes avec le même traitement que pour les archives chiffrées.
export async function copierRangementHistorique(volume, travail, sauvegarde, source, { env, statfs = lireStatfs }) {
  const { entrees, total } = await inventaire(volume, true);
  const cleDirecte = /^[0-9a-f]{64}$/i.test(env.COFFRE_CLE) ? env.COFFRE_CLE : undefined;
  const cleCoffre = !cleDirecte && env.COFFRE_CLE_FICHIER ? resolve(env.COFFRE_CLE_FICHIER) : null;
  await espace(travail, 2 * total, statfs, 2 * entrees.size);
  const { copies, auxiliaires } = await preparerBases(volume, entrees, travail, statfs);
  const selection = [...entrees.values()].filter(e => !auxiliaires.has(e.nom));
  const octets = selection.reduce((somme, entree) =>
    somme + (entree.info.isFile() ? (copies.get(entree.nom) ?? entree).info.size : 0), 0);
  if (octets > MAX_OCTETS) throw erreur('LIMITE', 'Copie trop volumineuse.');
  await espace(travail, 2 * octets, statfs, 2 * selection.length);
  await mkdir(sauvegarde, { mode: 0o700 });
  await mkdir(source, { mode: 0o700 });
  for (const entree of selection) {
    const copie = join(sauvegarde, entree.nom), candidat = join(source, entree.nom);
    if (entree.info.isDirectory()) {
      await mkdir(copie, { mode: 0o700 });
      await mkdir(candidat, { mode: 0o700 });
      continue;
    }
    const origine = copies.get(entree.nom) ?? entree;
    const hash = createHash('sha256');
    async function* copier() {
      for await (const bloc of blocsFichier(origine)) {
        hash.update(bloc);
        yield bloc;
      }
    }
    await ecrire(copie, copier());
    const entreeCopie = { chemin: copie, info: await lstat(copie) };
    const attendu = hash.digest();
    if (!attendu.equals(await empreinte(blocsFichier(entreeCopie)))) throw erreur('COPIE', 'Sauvegarde locale illisible.');
    await ecrire(candidat, blocsFichier(entreeCopie));
    if (!attendu.equals(await empreinte(blocsFichier({ chemin: candidat, info: await lstat(candidat) })))) {
      throw erreur('COPIE', 'Copie locale illisible.');
    }
    for (const chemin of [copie, candidat]) {
      if (copies.has(entree.nom)) verifierSqlite(chemin);
      await utimes(chemin, entree.info.mtime, entree.info.mtime);
      await synchroniser(chemin);
    }
  }
  for (const { nom, info } of selection.toReversed()) {
    if (!info.isDirectory()) continue;
    await utimes(join(sauvegarde, nom), info.mtime, info.mtime);
    await utimes(join(source, nom), info.mtime, info.mtime);
  }
  await verifierCoffre(sauvegarde, { cleCoffre, cleDirecte });
  verifierInventaire(entrees, (await inventaire(volume, true)).entrees);
}

export async function sauvegarderVolume(options) {
  if (typeof sqlite.backup !== 'function') throw erreur('SQLITE', 'Node.js 24 ou plus récent est requis.');
  const { volume, archive, cleCoffre, materiel, image } = await cheminsOperation(options);
  const statfs = options.statfs ?? lireStatfs;
  if (await present(archive)) throw erreur('EEXIST', 'Une archive existe déjà à cet emplacement.');
  const { entrees, total } = await inventaire(volume, options.migration);
  await espace(dirname(archive), total, statfs);
  const racineTemporaire = await realpath(tmpdir());
  if (contient(volume, racineTemporaire)) throw cheminInterdit();
  const temporaire = await mkdtemp(join(dirname(archive), '.iportail-archive-'));
  let travail;
  try {
    travail = await mkdtemp(join(racineTemporaire, '.iportail-sqlite-'));
    await verifierCoffre(volume, { cleCoffre, travail, entree: entrees.get(relative(volume, cheminsDonnees(volume).coffre)) });
    const { copies, auxiliaires } = await preparerBases(volume, entrees, travail, statfs);
    const selection = [...entrees.values()].filter(e => !auxiliaires.has(e.nom));
    const elements = selection.map(({ nom, info }) => ({
      nom, dossier: info.isDirectory(), date: info.mtimeMs,
      octets: copies.get(nom)?.info.size ?? (info.isFile() ? info.size : 0), sqlite: copies.has(nom),
    }));
    const manifeste = Buffer.from(JSON.stringify({ image, coffreExterne: Boolean(cleCoffre), elements }));
    const octets = elements.reduce((s, element) => s + element.octets, 0);
    if (manifeste.length > MAX_MANIFESTE || octets > MAX_OCTETS) throw erreur('LIMITE', 'Copie trop volumineuse.');
    await espace(dirname(archive), octets + manifeste.length + 32 * elements.length, statfs);
    async function* blocs() {
      const taille = Buffer.alloc(4);
      taille.writeUInt32BE(manifeste.length);
      yield taille;
      yield manifeste;
      for (const entree of selection) {
        if (entree.info.isDirectory()) continue;
        const hash = createHash('sha256');
        for await (const bloc of blocsFichier(copies.get(entree.nom) ?? entree)) {
          hash.update(bloc);
          yield bloc;
        }
        yield hash.digest();
      }
    }
    const fichier = join(temporaire, 'chiffre');
    await ecrire(fichier, chiffrer(materiel, blocs()));
    verifierInventaire(entrees, (await inventaire(volume, options.migration)).entrees);
    await link(fichier, archive); // Publication atomique, avec refus d’écraser une archive concurrente.
    await synchroniser(dirname(archive));
  } finally {
    if (travail) await rm(travail, { recursive: true, force: true });
    await rm(temporaire, { recursive: true, force: true });
  }
}

async function lireManifeste(lecteur) {
  const longueur = (await lecteur.tampon(4)).readUInt32BE();
  if (longueur > MAX_MANIFESTE || longueur > lecteur.tailleClaire - 4) throw archiveInvalide();
  let manifeste;
  try { manifeste = JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(await lecteur.tampon(longueur))); }
  catch { throw archiveInvalide(); }
  const { image, coffreExterne, elements } = manifeste ?? {};
  if (!IMAGE.test(image) || typeof coffreExterne !== 'boolean' || !Array.isArray(elements) || elements.length > MAX_ENTREES) throw archiveInvalide();
  const vus = new Set(), dossiers = new Set(['.']);
  let octets = 0, taille = longueur + 4;
  for (const element of elements) {
    const { nom, dossier, date, octets: n, sqlite: base } = element ?? {};
    if (!cheminValide(nom) || vus.has(nom) || !dossiers.has(dirname(nom)) || typeof dossier !== 'boolean' ||
        !Number.isFinite(date) || !Number.isSafeInteger(n) || n < 0 || n > MAX_OCTETS ||
        typeof base !== 'boolean' || (dossier && (n !== 0 || base))) throw archiveInvalide();
    vus.add(nom);
    if (dossier) dossiers.add(nom);
    else { octets += n; taille += n + 32; }
    if (octets > MAX_OCTETS) throw archiveInvalide();
  }
  if (taille !== lecteur.tailleClaire) throw archiveInvalide();
  return { image, coffreExterne, elements, octets };
}

export async function restaurerVolume(options) {
  const { volume, archive, cleCoffre, materiel, image } = await cheminsOperation(options);
  const parent = dirname(volume);
  await dossierReel(parent, true);
  if (await present(volume)) throw erreur('EEXIST', 'Le volume de destination existe déjà.');
  const { fichier, info } = await ouvrirFichier(archive, true);
  let lecteur, temporaire, reserve = false;
  try {
    lecteur = await lireArchive(fichier, info.size, materiel);
    const manifeste = await lireManifeste(lecteur);
    if (manifeste.image !== image) throw erreur('IMAGE', 'L’image sélectionnée diffère de celle de l’archive.');
    if (manifeste.coffreExterne !== Boolean(cleCoffre)) throw erreur('COFFRE', 'Rétablissez la configuration d’origine de la clé du coffre.');
    await espace(parent, manifeste.octets, options.statfs ?? lireStatfs);
    temporaire = await mkdtemp(join(parent, '.iportail-restauration-'));
    for (const { nom, dossier, octets } of manifeste.elements) {
      const cible = join(temporaire, nom);
      if (dossier) { await mkdir(cible, { mode: 0o700 }); continue; }
      const hash = createHash('sha256');
      async function* verifierBlocs() {
        for await (const bloc of lecteur.lire(octets)) {
          hash.update(bloc);
          yield bloc;
        }
      }
      await ecrire(cible, verifierBlocs());
      if (!hash.digest().equals(await lecteur.tampon(32))) throw archiveInvalide();
    }
    // Les lecteurs SQLite et coffre n’ouvrent que des données authentifiées.
    await lecteur.verifier();
    await verifierCoffre(temporaire, { cleCoffre });
    for (const { nom, date, sqlite: base } of manifeste.elements.toReversed()) {
      const cible = join(temporaire, nom);
      if (base) verifierSqlite(cible);
      await utimes(cible, date / 1000, date / 1000);
      await synchroniser(cible);
    }
    await synchroniser(temporaire);
    await mkdir(volume, { mode: 0o700 });
    reserve = true;
    await rename(temporaire, volume);
    reserve = false;
    temporaire = null;
    await synchroniser(parent);
  } finally {
    await lecteur?.fermer();
    await fichier.close();
    if (reserve) await rmdir(volume);
    if (temporaire) await rm(temporaire, { recursive: true, force: true });
  }
}
