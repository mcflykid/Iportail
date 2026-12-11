// Adaptateur privé du volume historique du lecteur. L’app ne reçoit ni chemin, ni descripteur,
// ni constructeur SQLite, ni accès aux autres clés du coffre.
import { closeSync, constants, fchmodSync, fstatSync, lstatSync, mkdirSync, openSync } from 'node:fs';
import { dirname, isAbsolute, join, relative, resolve, sep } from 'node:path';
import { DatabaseSync, constants as sqlite } from 'node:sqlite';
import { pathToFileURL } from 'node:url';
import { cheminsDonnees } from '../chemins-donnees.js';
import { synchroniserDossier } from '../stockage/reprise-coffre.js';
import { CLE_ABONNEMENTS, encoderAbonnements, lireAbonnements, releverAbonnements } from './actualites-coffre.js';

const refuse = () => Object.assign(new Error('Stockage Actualités indisponible.'), { statut: 503 });
const SQLITE_READONLY = 8; // Code SQLite primaire, également conservé dans les codes étendus.
const lectureSeuleQuota = () => Object.assign(new Error('Plafond de stockage atteint. Actualités est en lecture seule.'),
  { code: 'QUOTA_MODULE', statut: 507 });
const reglagesSql = new Set(['PRAGMA secure_delete = ON', 'PRAGMA journal_mode = WAL', 'PRAGMA table_info(articles)',
  'PRAGMA table_info(flux)', 'PRAGMA user_version', 'PRAGMA user_version = 1', 'PRAGMA user_version = 2',
  'PRAGMA user_version = 3', 'PRAGMA wal_checkpoint(TRUNCATE)', 'VACUUM']);

function verifierFichier(dossier, fichier, lectureSeule) {
  const segments = relative(dossier, dirname(fichier)).split(sep);
  if (!lectureSeule) mkdirSync(dossier, { recursive: true, mode: 0o700 });
  if (!segments.length || segments.includes('..') || isAbsolute(segments.join(sep)) || !lstatSync(dossier).isDirectory()) throw refuse();
  let parent = dossier;
  for (const nom of segments) {
    parent = join(parent, nom);
    if (!lectureSeule) {
      try { mkdirSync(parent, { mode: 0o700 }); } catch (e) { if (e.code !== 'EEXIST') throw e; }
    }
    if (!lstatSync(parent).isDirectory()) throw refuse();
  }
  const journaux = new Set();
  for (const suffixe of ['-wal', '-shm', '-journal']) {
    const st = lstatSync(fichier + suffixe, { throwIfNoEntry: false });
    if (st && (!st.isFile() || st.nlink !== 1)) throw refuse();
    if (st) journaux.add(suffixe);
  }
  const mode = lectureSeule ? constants.O_RDONLY : constants.O_RDWR | constants.O_CREAT;
  const fd = openSync(fichier, mode | constants.O_NOFOLLOW | constants.O_NONBLOCK, 0o600);
  try {
    const st = fstatSync(fd);
    if (!st.isFile() || st.nlink !== 1) throw refuse();
    if (!lectureSeule && (st.mode & 0o777) !== 0o600) fchmodSync(fd, 0o600);
  } finally { closeSync(fd); }
  if (lectureSeule && !journaux.size) {
    // Sans journal à rejouer, ouvrir sans créer les fichiers auxiliaires d’une base WAL.
    const uri = pathToFileURL(fichier);
    uri.searchParams.set('immutable', '1');
    return uri;
  }
  if (lectureSeule && (journaux.has('-journal') || !journaux.has('-wal') || !journaux.has('-shm'))) throw refuse();
  return fichier;
}

export function persistanceActualites(dossier, coffre, quota) {
  const racine = resolve(dossier);
  const chemins = cheminsDonnees(racine);
  const lectureSeule = () => Boolean(quota && quota.etat() !== null);
  function verifierEcriture() {
    if (quota?.etat() === 'plafond') throw lectureSeuleQuota();
    quota?.verifierEcriture(chemins.actualitesBase);
  }
  const clePermise = cle => {
    if (cle !== CLE_ABONNEMENTS && cle !== 'ACTUALITES_INDEX_KEY') throw refuse();
    return cle;
  };
  return Object.freeze({
    coffre: coffre && Object.freeze({
      lire: cle => coffre.lire(clePermise(cle)), ecrire(cle, valeur) { verifierEcriture(); coffre.ecrire(clePermise(cle), valeur); },
      relireValeur: cle => coffre.relireValeur(clePermise(cle)), synchroniser() { verifierEcriture(); synchroniserDossier(chemins.coffre); },
      encoderAbonnements, lireAbonnements, releverAbonnements,
    }),
    lectureSeule, verifierEcriture,
    avecBase(action) {
      if (quota && quota.etat() !== null && quota.etat() !== 'plafond') throw refuse();
      const readOnly = lectureSeule();
      const fichier = chemins.actualitesBase;
      quota?.verifierChemins(fichier, fichier + '-wal', fichier + '-shm', fichier + '-journal');
      const chemin = verifierFichier(racine, fichier, readOnly);
      const db = new DatabaseSync(chemin, { allowExtension: false, readOnly });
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
      } catch (e) {
        if (readOnly && (e.errcode & 255) === SQLITE_READONLY) throw lectureSeuleQuota();
        throw e;
      } finally { db.close(); }
    },
  });
}
