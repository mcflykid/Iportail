import { closeSync, existsSync, openSync } from 'node:fs';
import { DatabaseSync } from 'node:sqlite';
import { performance } from 'node:perf_hooks';
import { choixNotification, creerCentreNotifications, entreeAuCentre, graviteNotification } from './centre-notifications.js';
import { SERVICES_SUIVIS, SOURCES_SAUVEGARDES } from './services-types.js';
import { noterJournal } from './journal.js';
import { lireSauvegardeSynology, preparerSuiviSauvegardesSynology, releverSauvegardeSynology } from './sauvegardes-synology.js';
import { PAS as PAS_SERVICES } from './stockage.js';

export { PAS_SERVICES };
const HEURE = 3_600_000;
const JOUR = 24 * HEURE;
const SEMAINE = 7 * JOUR;
const DERNIERE_LECTURE = 30 * JOUR;
const RELEVE_SAUVEGARDES = HEURE;
const MAX_INCIDENTS_PAR_SERVICE = 50;  // borne de stockage ; la fiche n'en affiche que les plus récents
const INCIDENTS_AFFICHES = 10;
export const MAX_MAINTENANCE_MINUTES = 24 * 60;
const ETATS_MESURES = new Set(['ok', 'injoignable', 'refuse', 'non-configure']);
const donneesVides = () => ({ services: [], sauvegardes: [] });
const creneau = (date, pas) => Math.floor(date / pas) * pas;
const pourcentage = (reussites, total) => Math.round(reussites * 1000 / total) / 10;

function avecBase(fichier, action) {
  closeSync(openSync(fichier, 'a', 0o600));
  const db = new DatabaseSync(fichier);
  try {
    db.exec(`
      PRAGMA busy_timeout = 1000;
      CREATE TABLE IF NOT EXISTS suivi_services_meta (cle TEXT PRIMARY KEY, date INTEGER NOT NULL) STRICT;
      CREATE TABLE IF NOT EXISTS suivi_services_releves (
        service TEXT NOT NULL, cle TEXT NOT NULL, date INTEGER NOT NULL, ok INTEGER NOT NULL, ms INTEGER,
        PRIMARY KEY(service, cle, date)
      ) STRICT, WITHOUT ROWID;
      CREATE INDEX IF NOT EXISTS suivi_services_releves_date ON suivi_services_releves(date);
      CREATE TABLE IF NOT EXISTS suivi_services_etats (
        service TEXT PRIMARY KEY, cle TEXT NOT NULL, date INTEGER NOT NULL,
        actif INTEGER NOT NULL, consecutifs INTEGER NOT NULL
      ) STRICT;
      CREATE TABLE IF NOT EXISTS suivi_services_fiches (
        service TEXT PRIMARY KEY, cle TEXT NOT NULL, date INTEGER NOT NULL,
        etat TEXT NOT NULL, dernierSucces INTEGER
      ) STRICT;
      CREATE TABLE IF NOT EXISTS suivi_services_incidents (
        id INTEGER PRIMARY KEY AUTOINCREMENT, service TEXT NOT NULL, cle TEXT NOT NULL,
        debut INTEGER NOT NULL, date INTEGER NOT NULL, resolution INTEGER
      ) STRICT;
      CREATE INDEX IF NOT EXISTS suivi_services_incident_actif
        ON suivi_services_incidents(service, cle, id DESC) WHERE resolution IS NULL;
      CREATE TABLE IF NOT EXISTS suivi_services_maintenances (
        service TEXT PRIMARY KEY, debut INTEGER NOT NULL, jusqua INTEGER NOT NULL
      ) STRICT;
      CREATE TABLE IF NOT EXISTS suivi_sauvegardes_alertes (source TEXT PRIMARY KEY) STRICT;
      CREATE TABLE IF NOT EXISTS suivi_sauvegardes (
        source TEXT NOT NULL, id TEXT NOT NULL, date INTEGER NOT NULL, observe INTEGER NOT NULL,
        PRIMARY KEY(source, id)
      ) STRICT;
    `);
    preparerSuiviSauvegardesSynology(db);
    return action(db);
  } finally { db.close(); }
}

function transaction(db, action) {
  db.exec('BEGIN IMMEDIATE');
  try { action(); db.exec('COMMIT'); }
  catch (erreur) { db.exec('ROLLBACK'); throw erreur; }
}

function dernierCreneau(db, cle) {
  return db.prepare('SELECT date FROM suivi_services_meta WHERE cle=?').get(cle)?.date ?? -Infinity;
}

function marquerCreneau(db, cle, date) {
  db.prepare('INSERT OR REPLACE INTO suivi_services_meta VALUES (?, ?)').run(cle, date);
}

function dernierSucces(db, id, cle, date) {
  return db.prepare('SELECT date FROM suivi_services_releves WHERE service=? AND cle=? AND ok=1 AND date<=? ORDER BY date DESC LIMIT 1')
    .get(id, cle, date)?.date ?? null;
}

function releverService(db, { id, cle, mesure, ms }, date, notifier) {
  const ok = mesure === 'ok';
  db.prepare('INSERT INTO suivi_services_releves VALUES (?, ?, ?, ?, ?)').run(id, cle, date, Number(ok), ms);
  const fiche = db.prepare('SELECT dernierSucces FROM suivi_services_fiches WHERE service=? AND cle=?').get(id, cle);
  const succes = ok ? date : fiche ? fiche.dernierSucces : dernierSucces(db, id, cle, date);
  db.prepare('INSERT OR REPLACE INTO suivi_services_fiches VALUES (?, ?, ?, ?, ?)').run(id, cle, date, mesure, succes);
  const etat = db.prepare('SELECT * FROM suivi_services_etats WHERE service=? AND cle=?').get(id, cle);
  const actif = Boolean(etat?.actif), panne = !ok;
  let consecutifs = panne !== actif ? 1 : 0;
  if (consecutifs && etat?.date === date - PAS_SERVICES) consecutifs += etat.consecutifs;
  const confirme = consecutifs >= 2;
  let incident;
  if (confirme && panne) {
    incident = Number(db.prepare('INSERT INTO suivi_services_incidents (service, cle, debut, date) VALUES (?, ?, ?, ?)')
      .run(id, cle, date - PAS_SERVICES, date).lastInsertRowid);
  } else if (actif) {
    incident = db.prepare(`UPDATE suivi_services_incidents SET date=?, resolution=?
      WHERE id=(SELECT id FROM suivi_services_incidents WHERE service=? AND cle=? AND resolution IS NULL ORDER BY id DESC LIMIT 1)
      RETURNING id`).get(date, confirme ? date : null, id, cle)?.id;
  }
  if (confirme) notifier('service-' + id, panne ? 'incident' : 'retabli', incident);
  db.prepare('INSERT OR REPLACE INTO suivi_services_etats VALUES (?, ?, ?, ?, ?)')
    .run(id, cle, date, Number(confirme ? panne : actif), confirme ? 0 : consecutifs);
}

function listeSauvegardes(db, seuils, maintenant) {
  return db.prepare("SELECT * FROM suivi_sauvegardes WHERE source <> 'homeassistant' AND observe > ? ORDER BY source, id").all(maintenant - DERNIERE_LECTURE)
    .map(({ source, id, date, observe }) => {
      const ageMs = Math.max(0, maintenant - date);
      const seuilJours = seuils[source];
      const tache = source === 'synology' ? id.slice('synology-'.length) : null;
      return { id, source, nom: SOURCES_SAUVEGARDES[source] + (tache === null ? '' : ' · tâche ' + tache),
        date, observe, ageMs, seuilJours, ancienne: ageMs >= seuilJours * JOUR };
    });
}

function releverSauvegardes(db, resultats, seuils, maintenant, notifier) {
  db.prepare("DELETE FROM suivi_sauvegardes WHERE source <> 'synology' AND observe <= ?").run(maintenant - DERNIERE_LECTURE);
  const lire = db.prepare('SELECT date FROM suivi_sauvegardes WHERE source=? AND id=?');
  const enregistrer = db.prepare('INSERT OR REPLACE INTO suivi_sauvegardes VALUES (?, ?, ?, ?)');
  const retirer = db.prepare('DELETE FROM suivi_sauvegardes WHERE source=? AND id=?');
  for (const source of Object.keys(SOURCES_SAUVEGARDES)) {
    if (source === 'synology') continue;
    const valeurs = resultats?.[source];
    if (!Array.isArray(valeurs)) continue;
    const ids = new Set();
    let journalise = false;
    for (const { id, date } of valeurs.slice(0, 20)) {
      if (id !== source) continue;
      ids.add(id);
      if (Number.isSafeInteger(date) && date > 0 && date <= maintenant) {
        // Une sauvegarde plus récente que la précédente observée : ligne du journal d'activité (jamais au premier relevé).
        const avant = lire.get(source, id)?.date;
        if (avant !== undefined && date > avant && !journalise) {
          journalise = true;
          noterJournal(db, 'sauvegarde-' + source, maintenant);
        }
        enregistrer.run(source, id, date, maintenant);
      } else {
        // Une tâche toujours présente peut avoir échoué depuis son dernier succès.
        const conservee = lire.get(source, id)?.date;
        if (conservee !== undefined) enregistrer.run(source, id, conservee, maintenant);
      }
    }
    for (const { id } of db.prepare('SELECT id FROM suivi_sauvegardes WHERE source=?').all(source)) {
      if (!ids.has(id)) retirer.run(source, id);
    }
  }
  const courantes = listeSauvegardes(db, seuils, maintenant);
  const signal = db.prepare('SELECT 1 FROM suivi_sauvegardes_alertes WHERE source=?');
  for (const source of Object.keys(SOURCES_SAUVEGARDES)) {
    if (source === 'synology') continue;
    if (!Array.isArray(resultats?.[source])) continue;
    const visibles = courantes.filter((s) => s.source === source);
    if (!visibles.length) {
      db.prepare('DELETE FROM suivi_sauvegardes_alertes WHERE source=?').run(source);
      continue;
    }
    const ancienne = visibles.some((s) => s.ancienne);
    if (ancienne === Boolean(signal.get(source))) continue;
    if (ancienne) db.prepare('INSERT INTO suivi_sauvegardes_alertes VALUES (?)').run(source);
    else db.prepare('DELETE FROM suivi_sauvegardes_alertes WHERE source=?').run(source);
    notifier('sauvegarde-' + source, ancienne ? 'incident' : 'retabli');
  }
  releverSauvegardeSynology(db, resultats?.synology, seuils.synology, maintenant, notifier,
    () => noterJournal(db, 'sauvegarde-synology', maintenant));
}

function lireService(lireReleves, { id, cle }, maintenant) {
  const releves = lireReleves.all(id, cle, maintenant - SEMAINE, maintenant);
  const dernier = releves.at(-1);
  if (!dernier) return [];
  const historique = new Map();
  let observations24h = 0, reussites24h = 0, reussites7j = 0;
  for (const { date, ok } of releves) {
    if (date > maintenant - JOUR) {
      observations24h++;
      reussites24h += ok;
    }
    reussites7j += ok;
    const heure = creneau(date, HEURE);
    const point = historique.get(heure) ?? { date: heure, observations: 0, reussites: 0 };
    point.observations++;
    point.reussites += ok;
    historique.set(heure, point);
  }
  return [{
    id, nom: SERVICES_SUIVIS[id], disponible: Boolean(dernier.ok), date: dernier.date,
    ...(dernier.ms !== null ? { tempsReponseMs: dernier.ms } : {}),
    ...(observations24h ? { disponibilite24h: pourcentage(reussites24h, observations24h), observations24h } : {}),
    disponibilite7j: pourcentage(reussites7j, releves.length), observations7j: releves.length,
    historique: [...historique.values()],
  }];
}

export function creerSuiviServices({ fichier, sondes, lireSauvegardes, horloge = Date.now,
  reglages = () => ({}), seuilsJours = {}, actif = true, journal = () => {}, noterDiscord }) {
  const seuils = Object.fromEntries(Object.keys(SOURCES_SAUVEGARDES).map((id) => {
    const seuil = Number(seuilsJours[id]);
    return [id, Number.isInteger(seuil) && seuil >= 1 && seuil <= 365 ? seuil : 7];
  }));
  let enCours, minuterie;
  async function executer() {
    const maintenant = horloge();
    const date = creneau(maintenant, PAS_SERVICES);
    const dateSauvegardes = creneau(maintenant, RELEVE_SAUVEGARDES);
    const [aRelever, aVerifier] = avecBase(fichier, (db) =>
      [dernierCreneau(db, 'services') < date, dernierCreneau(db, 'sauvegardes') < dateSauvegardes]);
    if (!aRelever && !aVerifier) return;
    const controles = aRelever ? sondes() : [];
    const [releves, sauvegardes] = await Promise.all([
      Promise.all(controles.map(async ({ id, cle, sonder, sonderEtat }) => {
        const debut = performance.now();
        let mesure = 'injoignable';
        try {
          if (sonderEtat) {
            const etat = await sonderEtat();
            if (ETATS_MESURES.has(etat)) mesure = etat;
          } else if (await sonder() === true) mesure = 'ok';
        } catch { /* Une erreur de transport est une panne mesurée. */ }
        return { id, cle, mesure, ms: mesure === 'ok' ? Math.round(performance.now() - debut) : null };
      })),
      aVerifier ? Promise.resolve().then(lireSauvegardes) : null,
    ]);
    avecBase(fichier, (db) => {
      const centre = creerCentreNotifications(db);
      // Un service en maintenance ne produit ni bannière, ni salon Discord ; l'entrée du centre est conservée, masquée.
      const enMaintenance = db.prepare('SELECT 1 FROM suivi_services_maintenances WHERE service=? AND jusqua>?');
      const notifier = (type, variante, incident) => {
        const silence = type.startsWith('service-') && Boolean(enMaintenance.get(type.slice('service-'.length), maintenant));
        const gravite = graviteNotification(type, variante);
        const choix = choixNotification(reglages(), type, {}, { gravite, date: maintenant });
        const evenement = { type, variante, gravite, date: maintenant, banniere: choix.banniere };
        centre.ajouter({ ...evenement, incident, masquee: silence || !entreeAuCentre(choix) });
        if (!silence) noterDiscord?.(db, evenement);
      };
      transaction(db, () => {
        if (aRelever && dernierCreneau(db, 'services') < date) {
          for (const releve of releves) releverService(db, releve, date, notifier);
          db.prepare('DELETE FROM suivi_services_releves WHERE date <= ?').run(date - SEMAINE);
          db.prepare('DELETE FROM suivi_services_incidents WHERE date <= ?').run(date - DERNIERE_LECTURE);
          db.prepare(`DELETE FROM suivi_services_incidents WHERE id IN (SELECT id FROM (
            SELECT id, ROW_NUMBER() OVER (PARTITION BY service ORDER BY id DESC) rang FROM suivi_services_incidents) WHERE rang > ?)`)
            .run(MAX_INCIDENTS_PAR_SERVICE);
          db.prepare('DELETE FROM suivi_services_maintenances WHERE jusqua <= ?').run(maintenant);
          marquerCreneau(db, 'services', date);
        }
        if (aVerifier && dernierCreneau(db, 'sauvegardes') < dateSauvegardes) {
          releverSauvegardes(db, sauvegardes, seuils, maintenant, notifier);
          marquerCreneau(db, 'sauvegardes', dateSauvegardes);
        }
      });
    });
  }
  function relever() {
    if (!actif) return Promise.resolve();
    enCours ??= executer().finally(() => { enCours = null; });
    return enCours;
  }
  return {
    relever,
    lireIncident(service, id) {
      if (!existsSync(fichier)) return null;
      const db = new DatabaseSync(fichier, { readOnly: true });
      try {
        db.exec('PRAGMA busy_timeout = 1000');
        if (!db.prepare("SELECT 1 FROM sqlite_schema WHERE name='suivi_services_incidents'").get()) return null;
        const incident = db.prepare('SELECT debut, date, resolution FROM suivi_services_incidents WHERE service=? AND id=? AND date>?')
          .get(service, id, horloge() - DERNIERE_LECTURE);
        return incident ? { ...incident } : null;
      } finally { db.close(); }
    },
    // Pose la maintenance d'un service configuré pour une durée bornée (elle expire seule). Renvoie sa fin, ou null si refusée.
    mettreEnMaintenance(id, minutes) {
      if (!actif || !Number.isInteger(minutes) || minutes < 1 || minutes > MAX_MAINTENANCE_MINUTES) return null;
      if (!Object.hasOwn(SERVICES_SUIVIS, id) || !sondes().some((s) => s.id === id)) return null;
      const debut = horloge(), jusqua = debut + minutes * 60_000;
      avecBase(fichier, (db) => db.prepare('INSERT OR REPLACE INTO suivi_services_maintenances VALUES (?, ?, ?)').run(id, debut, jusqua));
      return { debut, jusqua };
    },
    leverMaintenance(id) {
      if (!actif || !Object.hasOwn(SERVICES_SUIVIS, id) || !existsSync(fichier)) return false;
      return avecBase(fichier, (db) => db.prepare('DELETE FROM suivi_services_maintenances WHERE service=?').run(id).changes > 0);
    },
    lireFiche(id) {
      if (id === 'homeassistant' || !Object.hasOwn(SERVICES_SUIVIS, id)) return null;
      const fiche = { id, nom: SERVICES_SUIVIS[id], etat: 'non-configure', date: null, dernierSucces: null };
      const sonde = actif ? sondes().find((s) => s.id === id) : null;
      if (!sonde) return fiche;
      fiche.etat = 'perime';
      if (!existsSync(fichier)) return fiche;
      const db = new DatabaseSync(fichier, { readOnly: true });
      try {
        db.exec('PRAGMA busy_timeout = 1000');
        const table = db.prepare("SELECT 1 FROM sqlite_schema WHERE name=? AND type='table'");
        const maintenant = horloge();
        let recente = table.get('suivi_services_fiches') && db.prepare(
          'SELECT date, etat, dernierSucces FROM suivi_services_fiches WHERE service=? AND cle=? AND date<=?'
        ).get(id, sonde.cle, maintenant);
        if (!recente && table.get('suivi_services_releves')) {
          const releve = db.prepare('SELECT date, ok FROM suivi_services_releves WHERE service=? AND cle=? AND date<=? ORDER BY date DESC LIMIT 1')
            .get(id, sonde.cle, maintenant);
          if (releve) recente = { date: releve.date, etat: releve.ok ? 'ok' : 'injoignable',
            dernierSucces: dernierSucces(db, id, sonde.cle, maintenant) };
        }
        fiche.maintenance = table.get('suivi_services_maintenances')
          ? db.prepare('SELECT debut, jusqua FROM suivi_services_maintenances WHERE service=? AND jusqua>?').get(id, maintenant) ?? null : null;
        if (fiche.maintenance) fiche.maintenance = { ...fiche.maintenance };
        fiche.incidents = table.get('suivi_services_incidents')
          ? db.prepare(`SELECT debut, date, resolution FROM suivi_services_incidents WHERE service=? AND cle=? AND date>?
            ORDER BY id DESC LIMIT ?`).all(id, sonde.cle, maintenant - DERNIERE_LECTURE, INCIDENTS_AFFICHES).map((i) => ({ ...i })) : [];
        if (!recente) return fiche;
        const etat = maintenant - recente.date < 2 * PAS_SERVICES && ETATS_MESURES.has(recente.etat) ? recente.etat : 'perime';
        return { ...fiche, date: recente.date, dernierSucces: recente.dernierSucces, etat };
      } finally { db.close(); }
    },
    lire() {
      if (!actif || !existsSync(fichier)) return donneesVides();
      const db = new DatabaseSync(fichier, { readOnly: true });
      try {
        db.exec('PRAGMA busy_timeout = 1000');
        if (!db.prepare("SELECT 1 FROM sqlite_schema WHERE name='suivi_services_releves'").get()) return donneesVides();
        const maintenant = horloge();
        const lireReleves = db.prepare(`SELECT date, ok, ms FROM suivi_services_releves
          WHERE service=? AND cle=? AND date>? AND date<=? ORDER BY date`);
        return { services: sondes().flatMap((sonde) => lireService(lireReleves, sonde, maintenant)),
          sauvegardes: listeSauvegardes(db, seuils, maintenant),
          sauvegardeSynology: lireSauvegardeSynology(db, seuils.synology, maintenant) };
      } finally { db.close(); }
    },
    demarrer() {
      if (!actif || minuterie) return;
      const cycle = () => relever().catch(() => journal('[supervision] Relevé des services ou sauvegardes indisponible.'));
      minuterie = setInterval(cycle, 30_000);
      minuterie.unref();
      void cycle();
    },
    arreter() { clearInterval(minuterie); minuterie = null; return enCours; },
  };
}
