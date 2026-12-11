import { closeSync, constants, lstatSync, mkdirSync, openSync, realpathSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { DOSSIER_MIGRATION } from '../chemins-donnees.js';
import { montagesSousVolume } from './confinement-volume.js';

function prendreVerrou(chemin, dev, montages, exclusif) {
  const chemins = [chemin, ...['-journal', '-wal', '-shm'].map(suffixe => chemin + suffixe)];
  if (chemins.some(fichier => montages.has(fichier))) throw new Error('Verrou du volume invalide.');
  let info = lstatSync(chemin, { throwIfNoEntry: false });
  if (!info) {
    try { closeSync(openSync(chemin, constants.O_CREAT | constants.O_EXCL | constants.O_WRONLY, 0o600)); }
    catch (e) { if (e.code !== 'EEXIST') throw e; }
    info = lstatSync(chemin);
  }
  const fichierSur = fichier => fichier.isFile() && fichier.dev === dev && fichier.nlink === 1 && !(fichier.mode & 0o177);
  const annexes = chemins.slice(1).map(fichier => lstatSync(fichier, { throwIfNoEntry: false }));
  if (!fichierSur(info) || annexes.some(annexe => annexe && !fichierSur(annexe))) {
    throw new Error('Verrou du volume invalide.');
  }
  const db = new DatabaseSync(chemin);
  try {
    if (db.prepare('PRAGMA journal_mode').get().journal_mode !== 'delete') throw new Error('Mode du verrou du volume invalide.');
    db.exec(exclusif ? 'BEGIN EXCLUSIVE' : 'BEGIN');
    if (!exclusif) db.prepare('PRAGMA schema_version').get();
  } catch (e) {
    db.close();
    if (e.errcode === 5 || e.errcode === 6) throw new Error('Volume utilisé par un autre processus.', { cause: e });
    throw e;
  }
  return db;
}

function espaceVerrous(volume) {
  const support = lstatSync(volume);
  if (!support.isDirectory()) throw Object.assign(new Error('Répertoire du volume invalide.'), { code: 'OUTIL_REFUSE' });
  const reel = realpathSync(volume);
  const lien = join(reel, DOSSIER_MIGRATION);
  const montages = montagesSousVolume(reel);
  if (montages.has(lien)) throw new Error('Répertoire de verrouillage du volume invalide.');
  mkdirSync(lien, { recursive: true, mode: 0o700 });
  const rep = lstatSync(lien);
  if (!rep.isDirectory() || rep.dev !== support.dev || (rep.mode & 0o077)) throw new Error('Répertoire de verrouillage du volume invalide.');
  return { lien, dev: support.dev, montages };
}

export function verrouQuotaModule(volume, id) {
  if (!/^[a-z][a-z0-9-]*$/.test(id)) throw new Error('Identifiant de module invalide.');
  const { lien, dev, montages } = espaceVerrous(volume);
  return prendreVerrou(join(lien, 'quota-' + id + '.sqlite'), dev, montages, true);
}

// Les écrivains compatibles détiennent une lecture SQLite. Le système relâche les verrous à leur mort.
export function reserverVolume(volume, exclusif = false) {
  const racine = resolve(volume);
  if (!exclusif) mkdirSync(racine, { recursive: true, mode: 0o700 });
  const { lien, dev, montages } = espaceVerrous(racine);
  let admission, db;
  try {
    // Toute acquisition exclusive passe par ce verrou, tenu aussi pendant le passage en lecture.
    if (exclusif) admission = prendreVerrou(join(lien, 'transition.sqlite'), dev, montages, true);
    db = prendreVerrou(join(lien, 'verrou.sqlite'), dev, montages, exclusif);
  } catch (e) {
    admission?.close();
    throw e;
  }
  return {
    passerEnPartage() {
      if (!admission) return;
      db.exec('COMMIT; BEGIN');
      db.prepare('PRAGMA schema_version').get();
      admission.close();
      admission = undefined;
    },
    close() {
      try { db.close(); } finally { admission?.close(); }
    },
  };
}
