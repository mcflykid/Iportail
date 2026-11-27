import { identifiantMaison } from './energie-maison.js';

// Journal privé indépendant du tableau de supervision. SQLite écrit les transitions
// et leur état de référence dans la même transaction.
const RETENTION = 14 * 86_400_000;
const MAX = 500;
const ETATS_LAMPES = { on: 'allumage', off: 'extinction', indisponible: 'indisponible' };

export function creerJournalMaison(db) {
  db.exec(`
    CREATE TABLE IF NOT EXISTS maison_etats (
      id TEXT PRIMARY KEY, etat TEXT NOT NULL, date INTEGER NOT NULL
    ) STRICT;
    CREATE TABLE IF NOT EXISTS maison_evenements (
      id INTEGER PRIMARY KEY, date INTEGER NOT NULL, categorie TEXT NOT NULL, texte TEXT NOT NULL
    ) STRICT;
  `);
  const etatPrecedent = db.prepare('SELECT etat, date FROM maison_etats WHERE id = ?');
  const ecrireEtat = db.prepare('INSERT OR REPLACE INTO maison_etats VALUES (?, ?, ?)');
  const ajouter = db.prepare('INSERT INTO maison_evenements (date, categorie, texte) VALUES (?, ?, ?)');
  const lister = db.prepare('SELECT date, categorie, texte FROM maison_evenements WHERE date <= ? ORDER BY date DESC, id DESC LIMIT ?');
  const purger = db.prepare(`DELETE FROM maison_evenements WHERE date < ? OR id IN
    (SELECT id FROM maison_evenements ORDER BY date DESC, id DESC LIMIT -1 OFFSET ?)`);
  const purgerEtats = db.prepare('DELETE FROM maison_etats WHERE date < ?');

  function transaction(date, faire) {
    db.exec('BEGIN IMMEDIATE');
    try {
      faire();
      purger.run(date - RETENTION, MAX);
      purgerEtats.run(date - RETENTION);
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
          if (avant?.date >= date - RETENTION && Object.hasOwn(ETATS_LAMPES, avant.etat) && avant.etat !== etat) {
            ajouter.run(date, 'lumieres', `${nom.slice(0, 80)} : ${ETATS_LAMPES[etat]}`);
          }
        }
      });
    },
    appareil(nom, etat, date) {
      // Appelé dans la transaction du relevé déjà ouverte par la supervision.
      ajouter.run(date, 'appareils', `${nom} : ${etat.toLocaleLowerCase('fr')}`);
      purger.run(date - RETENTION, MAX);
    },
    camera(nom, date) {
      transaction(date, () => ajouter.run(date, 'cameras', `Caméra ${nom} : direct ouvert`));
    },
    lire(date) {
      transaction(date, () => {});
      return lister.all(date, MAX).map(({ date, categorie, texte }) => ({ quand: new Date(date).toISOString(), categorie, texte }));
    },
  };
}
