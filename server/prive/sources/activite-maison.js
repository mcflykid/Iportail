import { PAS } from '../../supervision/stockage.js';
import { identifiantMaison } from './energie-maison.js';

// Journal privé indépendant du tableau de supervision. SQLite écrit les transitions
// et leur état de référence dans la même transaction.
export const RETENTION_MAISON = 14 * 86_400_000;
const MAX = 500;
const ETATS_LAMPES = { on: 'allumage', off: 'extinction', indisponible: 'indisponible' };
const absent = (etat) => ['indisponible', 'unknown', 'unavailable'].includes(etat);
const qualite = (etat, avant, date) => absent(etat) ? 'absent'
  : absent(avant.etat) || date - avant.date > 2 * PAS ? 'estime' : 'mesure';
const projeterEvenement = ({ date, categorie, texte }) => ({ quand: new Date(date).toISOString(), categorie, texte });

export function creerJournalMaison(db) {
  db.exec(`
    CREATE TABLE IF NOT EXISTS maison_etats (
      id TEXT PRIMARY KEY, etat TEXT NOT NULL, date INTEGER NOT NULL
    ) STRICT;
    CREATE TABLE IF NOT EXISTS maison_evenements (
      id INTEGER PRIMARY KEY, date INTEGER NOT NULL, categorie TEXT NOT NULL, texte TEXT NOT NULL,
      appareil TEXT, qualite TEXT CHECK(qualite IN ('mesure', 'estime', 'absent'))
    ) STRICT;
  `);
  db.exec('BEGIN IMMEDIATE');
  try {
    const colonnes = new Set(db.prepare('PRAGMA table_info(maison_evenements)').all().map(({ name }) => name));
    if (!colonnes.has('appareil')) db.exec('ALTER TABLE maison_evenements ADD COLUMN appareil TEXT');
    if (!colonnes.has('qualite')) db.exec(`ALTER TABLE maison_evenements ADD COLUMN qualite TEXT CHECK(qualite IN ('mesure', 'estime', 'absent'))`);
    db.exec('CREATE INDEX IF NOT EXISTS maison_evenements_appareil ON maison_evenements(appareil, date, id)');
    db.exec('COMMIT');
  } catch (e) { db.exec('ROLLBACK'); throw e; }
  const etatPrecedent = db.prepare('SELECT etat, date FROM maison_etats WHERE id = ?');
  const ecrireEtat = db.prepare('INSERT OR REPLACE INTO maison_etats VALUES (?, ?, ?)');
  const ajouter = db.prepare('INSERT INTO maison_evenements (date, categorie, texte, appareil, qualite) VALUES (?, ?, ?, ?, ?)');
  const listerAppareil = db.prepare(`SELECT date, categorie, texte, qualite FROM maison_evenements
    WHERE appareil = ? AND date BETWEEN ? AND ? ORDER BY date DESC, id DESC LIMIT ?`);
  const lister = db.prepare('SELECT date, categorie, texte FROM maison_evenements WHERE date <= ? ORDER BY date DESC, id DESC LIMIT ?');
  const purgerEvenements = db.prepare(`DELETE FROM maison_evenements WHERE date < ? OR id IN
    (SELECT id FROM maison_evenements ORDER BY date DESC, id DESC LIMIT -1 OFFSET ?)`);
  const purgerEtats = db.prepare('DELETE FROM maison_etats WHERE date < ?');

  function purger(date) {
    purgerEvenements.run(date - RETENTION_MAISON, MAX);
    purgerEtats.run(date - RETENTION_MAISON);
  }

  function transaction(date, faire) {
    db.exec('BEGIN IMMEDIATE');
    try {
      faire();
      purger(date);
      db.exec('COMMIT');
    } catch (e) {
      db.exec('ROLLBACK');
      throw e;
    }
  }

  return {
    lampes(lampes, date, historique = []) {
      const ancien = new Map(historique.filter((entree) => entree?.id && entree?.dernier && !entree.prise)
        .map(({ id, dernier }) => [id, { date: dernier.t, etat: dernier.etat }]));
      transaction(date, () => {
        for (const { id, nom, etat, groupe } of lampes.slice(0, 160)) {
          if (groupe || typeof id !== 'string' || typeof nom !== 'string' || !Object.hasOwn(ETATS_LAMPES, etat)) continue;
          const cle = identifiantMaison(id);
          const sauvegarde = ancien.get(cle);
          const avant = etatPrecedent.get(cle) ?? (sauvegarde?.date < date ? sauvegarde : null);
          if (avant && avant.date >= date) continue;
          ecrireEtat.run(cle, etat, date);
          if (avant?.date >= date - RETENTION_MAISON && Object.hasOwn(ETATS_LAMPES, avant.etat) && avant.etat !== etat) {
            ajouter.run(date, 'lumieres', `${nom.slice(0, 80)} : ${ETATS_LAMPES[etat]}`, cle, qualite(etat, avant, date));
          }
        }
      });
    },
    appareil(id, nom, etat, libelle, avant, date) {
      // Appelé dans la transaction du relevé déjà ouverte par la supervision.
      ajouter.run(date, 'appareils', `${nom} : ${libelle.toLocaleLowerCase('fr')}`, id, qualite(etat, avant, date));
    },
    purger,
    camera(nom, date) {
      transaction(date, () => ajouter.run(date, 'cameras', `Caméra ${nom} : direct ouvert`, null, null));
    },
    lire(date) {
      transaction(date, () => {});
      return lister.all(date, MAX).map(projeterEvenement);
    },
    lireAppareil(date, id) {
      return listerAppareil.all(id, date - RETENTION_MAISON, date, MAX).map((ligne) => ({
        ...projeterEvenement(ligne), qualite: ligne.qualite,
      }));
    },
  };
}
