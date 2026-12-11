import { creerStockageAnomalies, compterEpisodes } from './anomalies.js';
import { creerCentreNotifications } from './centre-notifications.js';
import { closeSync, openSync } from 'node:fs';
import { DatabaseSync } from 'node:sqlite';
import { creerStockageLampes } from './lampes.js';
import { changementsConteneurs, compterJournal, lotJournal, marquerJournalEnvoye, noterJournal, preparerJournal, purgerJournal } from './journal.js';

export const PAS = 5 * 60 * 1000;
const JOUR = 24 * 60 * 60 * 1000;
const RETENTION = 30 * JOUR;
const RETENTION_ENVOIS = 7 * JOUR;
// Processeur par conteneur (décision du propriétaire, 1er décembre 2026) : 24 h de relevés, 48 conteneurs au plus par relevé,
// rien d’autre que le nom Docker et le pourcentage de processeur.
export const MAX_CPU_CONTENEURS = 48;
export const NOM_CONTENEUR = /^[a-zA-Z0-9][a-zA-Z0-9_.-]{0,127}$/;
const RETENTION_CPU_CONTENEURS = JOUR;

function preparerEnvois(db) {
  db.exec(`CREATE TABLE IF NOT EXISTS envois (
    id TEXT PRIMARY KEY, alias TEXT NOT NULL, contenu TEXT NOT NULL CHECK(length(contenu) <= 1800),
    bilan TEXT, date INTEGER NOT NULL, livre INTEGER,
    image BLOB CHECK(image IS NULL OR length(image) <= 262144), gravite TEXT
  ) STRICT;`);
  // Les files existantes restent lisibles, y compris les bilans enregistrés en texte seul.
  const colonnes = db.prepare('PRAGMA table_info(envois)').all();
  if (!colonnes.some(({ name }) => name === 'image')) {
    db.exec('ALTER TABLE envois ADD COLUMN image BLOB CHECK(image IS NULL OR length(image) <= 262144)');
  }
  if (!colonnes.some(({ name }) => name === 'gravite')) db.exec('ALTER TABLE envois ADD COLUMN gravite TEXT');
}

export function mettreEnFileNotification(db, type, date, contenu, gravite) {
  preparerEnvois(db);
  db.prepare(`INSERT OR IGNORE INTO envois (id, alias, contenu, date, gravite)
    VALUES (?, ?, ?, ?, ?)`).run('notification/' + type + '/' + date, type, contenu, date, gravite);
}

export function ouvrirStockage(fichier) {
  if (fichier !== ':memory:') closeSync(openSync(fichier, 'a', 0o600));
  const db = new DatabaseSync(fichier);
  let lampes, centre, observerAnomalies;
  try {
    db.exec(`
      PRAGMA page_size=4096;
      PRAGMA journal_mode=DELETE;
      PRAGMA synchronous=FULL;
      PRAGMA max_page_count=8192;
      CREATE TABLE IF NOT EXISTS mesures (
        date INTEGER PRIMARY KEY,
        valeurs TEXT NOT NULL CHECK(length(valeurs) <= 4096)
      ) STRICT;
      CREATE TABLE IF NOT EXISTS signaux (
        nom TEXT PRIMARY KEY, actif INTEGER NOT NULL, consecutifs INTEGER NOT NULL, date INTEGER NOT NULL
      ) STRICT;
      CREATE TABLE IF NOT EXISTS limites (
        alias TEXT PRIMARY KEY, jusqua INTEGER NOT NULL
      ) STRICT;
      CREATE TABLE IF NOT EXISTS bilans (
        machine TEXT PRIMARY KEY, dernier TEXT NOT NULL
      ) STRICT;
      CREATE TABLE IF NOT EXISTS etats_supervision (
        nom TEXT PRIMARY KEY CHECK(length(nom) <= 40), valeur TEXT NOT NULL CHECK(length(valeur) <= 128)
      ) STRICT;
      CREATE TABLE IF NOT EXISTS inventaire_maintenance (
        id INTEGER PRIMARY KEY CHECK(id = 1), valeur TEXT NOT NULL CHECK(length(valeur) <= 32768)
      ) STRICT;
      CREATE TABLE IF NOT EXISTS cpu_conteneurs (
        date INTEGER NOT NULL, nom TEXT NOT NULL CHECK(length(nom) BETWEEN 1 AND 128),
        cpu REAL NOT NULL CHECK(cpu >= 0 AND cpu <= 100000), PRIMARY KEY (date, nom)
      ) STRICT, WITHOUT ROWID;
    `);
    db.exec('BEGIN IMMEDIATE');
    preparerEnvois(db);
    preparerJournal(db);
    db.exec('COMMIT');
    centre = creerCentreNotifications(db);
    lampes = creerStockageLampes(db, transaction);
    observerAnomalies = creerStockageAnomalies(db);
  } catch (e) {
    db.close();
    throw e;
  }

  const ajouter = db.prepare('INSERT INTO mesures VALUES (?, ?)');
  const dernier = db.prepare('SELECT MAX(date) AS date FROM mesures');
  const lire = db.prepare('SELECT date, valeurs FROM mesures WHERE date BETWEEN ? AND ? ORDER BY date DESC LIMIT 288');
  const signal = db.prepare('SELECT actif, consecutifs, date FROM signaux WHERE nom=?');
  const signauxActifs = db.prepare('SELECT count(*) AS nombre FROM signaux WHERE actif=1 AND date BETWEEN ? AND ?');
  const enregistrerSignal = db.prepare(`
    INSERT INTO signaux VALUES (?, ?, ?, ?) ON CONFLICT(nom)
    DO UPDATE SET actif=excluded.actif, consecutifs=excluded.consecutifs, date=excluded.date
  `);
  const ajouterEnvoi = db.prepare('INSERT OR IGNORE INTO envois (id, alias, contenu, bilan, date, image, gravite) VALUES (?, ?, ?, ?, ?, ?, ?)');
  const trouverEnvoi = db.prepare('SELECT 1 FROM envois WHERE id=?');
  const prochainEnvoi = db.prepare(`
    SELECT id, alias, contenu, bilan, image, gravite FROM envois
    WHERE livre IS NULL AND date <= ? AND (? = 0 OR gravite = 'critique' OR (? = 1 AND substr(alias, 1, 6) = 'bilan-')
      OR (? = 1 AND bilan IS NOT NULL)) AND NOT EXISTS (
      SELECT 1 FROM limites WHERE limites.alias=envois.alias AND jusqua > ?
    )
    ORDER BY bilan IS NOT NULL, date, id LIMIT 1
  `);
  const marquerLivre = db.prepare('UPDATE envois SET livre=?, image=NULL WHERE id=?');
  const reporter = db.prepare(`
    INSERT INTO limites VALUES (?, ?) ON CONFLICT(alias)
    DO UPDATE SET jusqua=MAX(jusqua, excluded.jusqua)
  `);
  const prendreDernierBilan = db.prepare("SELECT dernier FROM bilans WHERE machine='nexus'");
  const memoriserBilan = db.prepare(`
    INSERT INTO bilans VALUES ('nexus', ?) ON CONFLICT(machine)
    DO UPDATE SET dernier=MAX(dernier, excluded.dernier)
  `);
  const purgerMesures = db.prepare('DELETE FROM mesures WHERE date <= ?');
  const ajouterCpu = db.prepare('INSERT OR REPLACE INTO cpu_conteneurs VALUES (?, ?, ?)');
  const purgerCpu = db.prepare('DELETE FROM cpu_conteneurs WHERE date <= ?');
  const purgerEnvois = db.prepare('DELETE FROM envois WHERE date <= ?');
  const purgerLimites = db.prepare('DELETE FROM limites WHERE jusqua <= ?');
  const lireEtat = db.prepare('SELECT valeur FROM etats_supervision WHERE nom=?');
  const enregistrerEtat = db.prepare(`INSERT INTO etats_supervision VALUES (?, ?)
    ON CONFLICT(nom) DO UPDATE SET valeur=excluded.valeur`);
  const lireInventaireMaintenance = db.prepare('SELECT valeur FROM inventaire_maintenance WHERE id=1');
  const ecrireInventaireMaintenance = db.prepare(`INSERT INTO inventaire_maintenance (id, valeur) VALUES (1, ?)
    ON CONFLICT(id) DO UPDATE SET valeur=excluded.valeur`);

  function transaction(traiter) {
    db.exec('BEGIN IMMEDIATE');
    try {
      traiter();
      db.exec('COMMIT');
    } catch (e) {
      db.exec('ROLLBACK');
      throw e;
    }
  }

  return {
    transaction, lampes, centre, observerAnomalies,
    fermer: () => db.close(),
    dernier: () => dernier.get().date,
    ajouter: (date, mesures) => ajouter.run(date, JSON.stringify(mesures)),
    // Liste [[nom, pourcentage], …] : noms Docker valides, valeurs finies et positives ; 48 premiers par ordre alphabétique.
    ajouterCpuConteneurs(date, liste) {
      if (!Number.isSafeInteger(date) || !Array.isArray(liste)) return 0;
      const valides = [...new Map(liste.filter((e) => Array.isArray(e) && typeof e[0] === 'string' && NOM_CONTENEUR.test(e[0])
        && typeof e[1] === 'number' && Number.isFinite(e[1]) && e[1] >= 0 && e[1] <= 100000)
        .map(([nom, cpu]) => [nom, Math.round(cpu * 100) / 100]))]
        .sort(([a], [b]) => a.localeCompare(b)).slice(0, MAX_CPU_CONTENEURS);
      for (const [nom, cpu] of valides) ajouterCpu.run(date, nom, cpu);   // appelé dans la transaction du cycle
      return valides.length;
    },
    historique(debut, fin = Number.MAX_SAFE_INTEGER) {
      return lire.all(debut, fin).reverse().map(({ date, valeurs }) => ({ date, ...JSON.parse(valeurs) }));
    },
    signal: (nom) => signal.get(nom),
    compterEcarts: depuis => compterEpisodes(db, depuis),
    compterSignauxActifs: (debut, fin) => signauxActifs.get(debut, fin).nombre,
    enregistrerSignal: (nom, actif, consecutifs, date) => enregistrerSignal.run(nom, Number(actif), consecutifs, date),
    lireEtat(nom) { return lireEtat.get(nom)?.valeur ?? null; },
    enregistrerEtat(nom, valeur) { enregistrerEtat.run(nom, String(valeur)); },
    lireInventaireMaintenance() {
      try { return JSON.parse(lireInventaireMaintenance.get()?.valeur ?? 'null'); } catch { return null; }
    },
    enregistrerInventaireMaintenance(valeur) {
      const texte = JSON.stringify(valeur);
      if (typeof texte !== 'string' || texte.length > 32768) return false;
      ecrireInventaireMaintenance.run(texte);
      return true;
    },
    ajouterEnvoi: (id, alias, contenu, date, bilan = null, image = null, gravite = null) => ajouterEnvoi.run(id, alias, contenu, bilan, date, image, gravite),
    trouverEnvoi: (id) => Boolean(trouverEnvoi.get(id)),
    // Pendant le silence programmé, seuls les critiques partent ; les bilans aussi, sauf si le propriétaire demande de les respecter.
    prochainEnvoi(date, critiquesSeulement = false, bilansIgnorentSilence = true) {
      const envoi = prochainEnvoi.get(date, Number(critiquesSeulement), Number(bilansIgnorentSilence), Number(bilansIgnorentSilence), date);
      return envoi?.image ? { ...envoi, image: Buffer.from(envoi.image) } : envoi;
    },
    marquerLivre({ id, bilan }, date) {
      transaction(() => {
        marquerLivre.run(date, id);
        if (bilan) memoriserBilan.run(bilan);
      });
    },
    reporter: (alias, date) => reporter.run(alias, date),
    journal: {
      noter: (type, date, detail) => noterJournal(db, type, date, detail),
      conteneurs: (liste) => changementsConteneurs(db, liste),
      lot: (groupe, maintenant, dernier) => lotJournal(db, groupe, maintenant, dernier),
      marquer: (ids, date) => marquerJournalEnvoye(db, ids, date),
      compter: (type, depuis) => compterJournal(db, type, depuis),
      purger: (date) => purgerJournal(db, date),
    },
    dernierBilan: () => prendreDernierBilan.get()?.dernier ?? null,
    purger(date) {
      centre.purger(date);
      purgerMesures.run(date - RETENTION);
      purgerCpu.run(date - RETENTION_CPU_CONTENEURS);
      purgerEnvois.run(date - RETENTION_ENVOIS);
      purgerLimites.run(date);
    },
  };
}
