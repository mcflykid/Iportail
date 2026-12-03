import { cheminsDonnees } from '../chemins-donnees.js';
import { closeSync, openSync } from 'node:fs';
import { DatabaseSync } from 'node:sqlite';
import { creerCentreNotifications } from './centre-notifications.js';

const ALERTES = {
  'mot-de-passe': { gravite: 'critique', banniere: true },
  'mode-local': { gravite: 'info', banniere: false },
};

// Le marqueur reste dans la même transaction que la notification et survit au redémarrage.
export function signalerAiDot(dossier, incident, actif, date, journal, notifier) {
  if (!dossier || !Object.hasOwn(ALERTES, incident)) return false;
  let db;
  try {
    const fichier = cheminsDonnees(dossier).supervision;
    closeSync(openSync(fichier, 'a', 0o600));
    db = new DatabaseSync(fichier);
    db.exec('CREATE TABLE IF NOT EXISTS incidents_aidot (incident TEXT PRIMARY KEY) STRICT');
    if (!actif) {
      db.prepare('DELETE FROM incidents_aidot WHERE incident=?').run(incident);
      return true;
    }
    if (db.prepare('SELECT 1 FROM incidents_aidot WHERE incident=?').get(incident)) return true;
    const centre = creerCentreNotifications(db);
    db.exec('BEGIN IMMEDIATE');
    if (db.prepare('INSERT OR IGNORE INTO incidents_aidot VALUES (?)').run(incident).changes) {
      const evenement = { type: 'aidot-' + incident, variante: 'incident', date, ...ALERTES[incident] };
      if (notifier) notifier(db, centre, evenement);
      else centre.ajouter(evenement);
    }
    db.exec('COMMIT');
    return true;
  } catch {
    try { journal('Notification AiDot indisponible'); } catch { /* Journal facultatif. */ }
    return false;
  } finally { db?.close(); }
}
