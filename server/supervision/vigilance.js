import { closeSync, openSync } from 'node:fs';
import { DatabaseSync } from 'node:sqlite';
import { CADENCES } from '../../web/public/cadences-sources.js';
import { choixNotification, creerCentreNotifications, entreeAuCentre } from './centre-notifications.js';

export function enregistrerVigilance(db, alertes, date, reglages, noterDiscord) {
  if (!alertes) return;
  const centre = creerCentreNotifications(db);
  db.exec(`CREATE TABLE IF NOT EXISTS vigilance_var (
    id INTEGER PRIMARY KEY CHECK (id = 1), niveaux TEXT NOT NULL
  ) STRICT`);
  db.exec('BEGIN IMMEDIATE');
  try {
    const ancien = JSON.parse(db.prepare('SELECT niveaux FROM vigilance_var WHERE id = 1').get()?.niveaux ?? '{}');
    const niveaux = Object.fromEntries(alertes.map(({ code, niveau }) => [code, niveau === 'rouge' ? 4 : niveau === 'orange' ? 3 : 2]));
    const aggravation = Math.max(0, ...Object.entries(niveaux)
      .filter(([code, niveau]) => niveau > (ancien[code] ?? 0)).map(([, niveau]) => niveau));
    if (aggravation >= 3) {
      const gravite = aggravation === 4 ? 'critique' : 'avertissement';
      const choix = choixNotification(reglages, 'vigilance', {}, { gravite, date });
      const evenement = { type: 'vigilance', variante: 'incident', gravite, date, banniere: choix.banniere };
      centre.ajouter({ ...evenement, masquee: !entreeAuCentre(choix) });
      noterDiscord?.(db, evenement);
    }
    db.prepare('INSERT OR REPLACE INTO vigilance_var (id, niveaux) VALUES (1, ?)').run(JSON.stringify(niveaux));
    db.exec('COMMIT');
  } catch (erreur) {
    db.exec('ROLLBACK');
    throw erreur;
  }
}

export function surveillerVigilance({ lire, fichier, reglages, journal, noterDiscord, horloge = Date.now }) {
  let actif = true, minuteur;
  async function relever() {
    try {
      const alertes = await lire();
      if (!actif || !alertes) return;
      closeSync(openSync(fichier, 'a', 0o600));
      const db = new DatabaseSync(fichier);
      try { enregistrerVigilance(db, alertes, horloge(), reglages(), noterDiscord); }
      finally { db.close(); }
    } catch {
      journal('[meteo] notification de vigilance indisponible');
    } finally {
      if (actif) minuteur = setTimeout(relever, CADENCES.vigilance).unref();
    }
  }
  void relever();
  return () => { actif = false; clearTimeout(minuteur); };
}
