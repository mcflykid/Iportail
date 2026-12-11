// Adaptateur privé du volume historique du lecteur. L’app ne reçoit ni chemin, ni descripteur,
// ni constructeur SQLite, ni accès aux autres clés du coffre.
import { closeSync, constants, fchmodSync, fstatSync, lstatSync, mkdirSync, openSync } from 'node:fs';
import { dirname, isAbsolute, join, relative, sep } from 'node:path';
import { DatabaseSync, constants as sqlite } from 'node:sqlite';
import { cheminsDonnees } from '../chemins-donnees.js';
import { synchroniserDossier } from '../stockage/reprise-coffre.js';
import { CLE_ABONNEMENTS, encoderAbonnements, lireAbonnements, releverAbonnements } from './actualites-coffre.js';

const refuse = () => Object.assign(new Error('Stockage Actualités indisponible.'), { statut: 503 });
const reglagesSql = new Set(['PRAGMA secure_delete = ON', 'PRAGMA journal_mode = WAL', 'PRAGMA table_info(articles)',
  'PRAGMA table_info(flux)', 'PRAGMA user_version', 'PRAGMA user_version = 1', 'PRAGMA user_version = 2',
  'PRAGMA user_version = 3', 'PRAGMA wal_checkpoint(TRUNCATE)', 'VACUUM']);

function verifierFichier(dossier, fichier) {
  const segments = relative(dossier, dirname(fichier)).split(sep);
  mkdirSync(dossier, { recursive: true, mode: 0o700 });
  if (!segments.length || segments.includes('..') || isAbsolute(segments.join(sep)) || !lstatSync(dossier).isDirectory()) throw refuse();
  let parent = dossier;
  for (const nom of segments) {
    parent = join(parent, nom);
    try { mkdirSync(parent, { mode: 0o700 }); } catch (e) { if (e.code !== 'EEXIST') throw e; }
    if (!lstatSync(parent).isDirectory()) throw refuse();
  }
  for (const suffixe of ['-wal', '-shm', '-journal']) {
    const st = lstatSync(fichier + suffixe, { throwIfNoEntry: false });
    if (st && (!st.isFile() || st.nlink !== 1)) throw refuse();
  }
  const fd = openSync(fichier, constants.O_RDWR | constants.O_CREAT | constants.O_NOFOLLOW | constants.O_NONBLOCK, 0o600);
  try {
    const st = fstatSync(fd);
    if (!st.isFile() || st.nlink !== 1) throw refuse();
    if ((st.mode & 0o777) !== 0o600) fchmodSync(fd, 0o600);
  } finally { closeSync(fd); }
}

export function persistanceActualites(dossier, coffre) {
  const chemins = cheminsDonnees(dossier);
  const clePermise = cle => {
    if (cle !== CLE_ABONNEMENTS && cle !== 'ACTUALITES_INDEX_KEY') throw refuse();
    return cle;
  };
  return Object.freeze({
    coffre: coffre && Object.freeze({
      lire: cle => coffre.lire(clePermise(cle)), ecrire: (cle, valeur) => coffre.ecrire(clePermise(cle), valeur),
      relireValeur: cle => coffre.relireValeur(clePermise(cle)), synchroniser: () => synchroniserDossier(chemins.coffre),
      encoderAbonnements, lireAbonnements, releverAbonnements,
    }),
    avecBase(action) {
      verifierFichier(dossier, chemins.actualitesBase);
      const db = new DatabaseSync(chemins.actualitesBase, { allowExtension: false });
      let compacter = false;
      function verifier(sql) {
        if (typeof sql !== 'string' || (/\b(?:attach|detach|pragma|vacuum|load_extension)\b/i.test(sql) && !reglagesSql.has(sql))) throw refuse();
        return sql;
      }
      try {
        db.exec('PRAGMA busy_timeout = 4000; PRAGMA temp_store = MEMORY');
        // Les versions récentes de node:sqlite contrôlent aussi les instructions compilées par le moteur.
        db.setAuthorizer?.((code, argument) => (code === sqlite.SQLITE_ATTACH && !(compacter && argument === '')
          || code === sqlite.SQLITE_DETACH) ? sqlite.SQLITE_DENY : sqlite.SQLITE_OK);
        return action(Object.freeze({
          exec(sql) {
            verifier(sql);
            compacter = sql === 'VACUUM';
            try { db.exec(sql); } finally { compacter = false; }
          },
          prepare(sql) {
            const requete = db.prepare(verifier(sql));
            return Object.freeze({ get: (...args) => requete.get(...args), all: (...args) => requete.all(...args), run: (...args) => requete.run(...args) });
          },
          indexer(normaliser) { db.function('sans_accents', { deterministic: true }, normaliser); },
        }));
      } finally { db.close(); }
    },
  });
}
