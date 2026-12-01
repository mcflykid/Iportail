import { closeSync, constants, lstatSync, mkdirSync, openSync, realpathSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { DOSSIER_MIGRATION } from '../chemins-donnees.js';

// Les écrivains compatibles détiennent une lecture SQLite. La migration exige un verrou exclusif.
// Le système relâche le verrou à la mort du processus, y compris si le PID appartient à un conteneur.
export function reserverVolume(volume, exclusif = false) {
  const racine = resolve(volume);
  if (!exclusif) mkdirSync(racine, { recursive: true, mode: 0o700 });
  const lien = join(realpathSync(racine), DOSSIER_MIGRATION);
  mkdirSync(lien, { recursive: true, mode: 0o700 });
  const rep = lstatSync(lien);
  if (!rep.isDirectory() || (rep.mode & 0o077)) throw new Error('Répertoire de verrouillage du volume invalide.');
  const chemin = join(lien, 'verrou.sqlite');
  let info = lstatSync(chemin, { throwIfNoEntry: false });
  if (!info) {
    try { closeSync(openSync(chemin, constants.O_CREAT | constants.O_EXCL | constants.O_WRONLY, 0o600)); }
    catch (e) { if (e.code !== 'EEXIST') throw e; }
    info = lstatSync(chemin);
  }
  if (!info.isFile() || info.nlink !== 1 || (info.mode & 0o177)) throw new Error('Verrou du volume invalide.');
  const db = new DatabaseSync(chemin);
  try {
    db.exec(exclusif ? 'BEGIN EXCLUSIVE' : 'BEGIN');
    if (!exclusif) db.prepare('PRAGMA schema_version').get();
  } catch (e) {
    db.close();
    if (e.errcode === 5 || e.errcode === 6) throw new Error('Volume utilisé par un autre processus.', { cause: e });
    throw e;
  }
  return db;
}
