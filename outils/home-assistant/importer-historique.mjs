// Importe les mesures enregistrées dans le recorder Home Assistant vers l'historique natif.
import { DatabaseSync } from 'node:sqlite';
import { realpathSync, statSync } from 'node:fs';
import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';

export const PAS = 5 * 60 * 1000;
const JOUR = 86400_000;
export const MESURES = Object.freeze({
  'sensor.kobra_s1_temperature_buse': ['kobra_buse', -40, 500],
  'sensor.kobra_s1_temperature_plateau': ['kobra_plateau', -40, 200],
  'sensor.ace_2_pro_humidite': ['ace_humidite', 0, 100],
  'sensor.ace_2_pro_temperature': ['ace_temperature', -40, 150],
});

function comparerFichiers(source, cible) {
  const sourceStat = statSync(source);
  const cibleStat = statSync(cible);
  if (sourceStat.dev === cibleStat.dev && sourceStat.ino === cibleStat.ino) {
    throw new Error('Les bases source et cible doivent être différentes.');
  }
}

function lireObservations(fichier, depuis, debut, fin) {
  const db = new DatabaseSync(fichier, { readOnly: true });
  let transaction = false;
  try {
    db.exec('BEGIN');
    transaction = true;
    const tables = new Set(db.prepare("SELECT name FROM sqlite_master WHERE type='table'").all().map(({ name }) => name));
    if (!tables.has('states_meta') || !tables.has('states')) throw new Error('Tables recorder absentes.');
    const meta = new Set(db.prepare('PRAGMA table_info(states_meta)').all().map(({ name }) => name));
    const states = new Set(db.prepare('PRAGMA table_info(states)').all().map(({ name }) => name));
    const temps = states.has('last_updated_ts') ? 'last_updated_ts'
      : states.has('last_changed_ts') ? 'last_changed_ts' : null;
    const cle = states.has('metadata_id') && meta.has('metadata_id') ? 'metadata_id'
      : states.has('entity_id') && meta.has('entity_id') ? 'entity_id' : null;
    if (!temps || !cle || !states.has('state') || !meta.has('entity_id')) throw new Error('Colonnes recorder incompatibles.');

    const noms = Object.keys(MESURES);
    const requete = db.prepare(
      'SELECT s."' + temps + '" AS date, m.entity_id, s.state ' +
      'FROM states AS s JOIN states_meta AS m ON m."' + cle + '"=s."' + cle + '" ' +
      'WHERE m.entity_id IN (?, ?, ?, ?) AND s."' + temps + '" >= ? AND s."' + temps + '" < ? ' +
      'ORDER BY s."' + temps + '"',
    );
    const creneaux = new Map();
    for (const row of requete.iterate(...noms, depuis / 1000, fin / 1000)) {
      if (row.state === null || String(row.state).trim() === '') continue;
      const valeur = Number(row.state);
      if (!Number.isFinite(row.date) || !Number.isFinite(valeur)) continue;
      const [champ, min, max] = MESURES[row.entity_id];
      if (valeur < min || valeur > max) continue;
      const date = Math.floor(row.date * 1000 / PAS) * PAS;
      if (date < debut || date >= fin) continue;
      let creneau = creneaux.get(date);
      if (!creneau) { creneau = { mesures: {}, instants: {} }; creneaux.set(date, creneau); }
      if (row.date > (creneau.instants[champ] ?? -Infinity)) {
        creneau.mesures[champ] = valeur;
        creneau.instants[champ] = row.date;
      }
    }
    return [...creneaux].sort(([a], [b]) => a - b)
      .map(([date, ligne]) => ({ date, mesures: ligne.mesures }));
  } finally {
    if (transaction) db.exec('ROLLBACK');
    db.close();
  }
}

function ouvrirCibleExistante(fichier) {
  const db = new DatabaseSync(fichier);
  try {
    const table = db.prepare("SELECT 1 FROM sqlite_master WHERE type='table' AND name='mesures'").get();
    const colonnes = table ? new Map(db.prepare('PRAGMA table_info(mesures)').all().map((colonne) => [colonne.name, colonne])) : null;
    if (!colonnes?.has('date') || !colonnes.has('valeurs') || colonnes.get('date').pk !== 1) {
      throw new Error('Base cible du portail absente ou incompatible.');
    }
    return db;
  } catch (erreur) {
    db.close();
    throw erreur;
  }
}

export function importerHistorique({ source, cible, jours = 30, simulation = false, maintenant = Date.now() }) {
  if (!Number.isInteger(jours) || jours < 1 || jours > 30) throw new RangeError('La période doit être comprise entre 1 et 30 jours.');
  const fichierSource = realpathSync(source);
  let fichierCible = null;
  if (cible) {
    try { fichierCible = realpathSync(cible); }
    catch { throw new Error('La base cible du portail doit déjà exister.'); }
  }
  if (fichierCible) comparerFichiers(fichierSource, fichierCible);

  const fin = Math.floor(maintenant / PAS) * PAS;
  const depuis = maintenant - jours * JOUR;
  const debut = Math.floor(depuis / PAS) * PAS;
  const lignes = lireObservations(fichierSource, depuis, debut, fin);
  const base = { jours, releves: lignes.length,
    valeurs: lignes.reduce((total, ligne) => total + Object.keys(ligne.mesures).length, 0),
    debut, fin };
  if (simulation) return { simulation: true, ...base };
  if (!fichierCible) throw new TypeError('La base cible préexistante est requise hors simulation.');

  const db = ouvrirCibleExistante(fichierCible);
  let ajoutees = 0, enrichies = 0, ignorees = 0;
  try {
    const lire = db.prepare('SELECT valeurs FROM mesures WHERE date=?');
    const ecrire = db.prepare('INSERT INTO mesures (date, valeurs) VALUES (?, ?) ON CONFLICT(date) DO UPDATE SET valeurs=excluded.valeurs');
    db.exec('BEGIN IMMEDIATE');
    try {
      for (const ligne of lignes) {
        const existante = lire.get(ligne.date);
        const valeurs = existante ? JSON.parse(existante.valeurs) : {};
        let changements = 0;
        for (const [nom, valeur] of Object.entries(ligne.mesures)) {
          if (valeurs[nom] === undefined || valeurs[nom] === null) { valeurs[nom] = valeur; changements += 1; }
        }
        if (!changements) { ignorees += 1; continue; }
        ecrire.run(ligne.date, JSON.stringify(valeurs));
        if (existante) enrichies += 1;
        else ajoutees += 1;
      }
      db.exec('COMMIT');
    } catch (erreur) {
      db.exec('ROLLBACK');
      throw erreur;
    }
  } finally {
    db.close();
  }
  return { simulation: false, ...base, ajoutees, enrichies, ignorees };
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  const args = new Map();
  for (let i = 2; i < process.argv.length; i += 1) {
    const valeur = process.argv[i];
    if (valeur === '--simulation') args.set('simulation', true);
    else if (['--source', '--cible', '--jours'].includes(valeur)) { args.set(valeur, process.argv[i + 1]); i += 1; }
    else { console.error('Option inconnue.'); process.exitCode = 2; process.exit(); }
  }
  try {
    const jours = Number(args.get('--jours') ?? 30);
    const simulation = args.has('simulation');
    const source = args.get('--source');
    const cible = args.get('--cible');
    if (!source || (!simulation && !cible)) throw new Error();
    const resultat = importerHistorique({ source, cible, jours, simulation });
    console.log(JSON.stringify(resultat));
  } catch {
    console.error('Import impossible. Utilisez une base recorder lisible et une base portail existante.');
    process.exitCode = 1;
  }
}
