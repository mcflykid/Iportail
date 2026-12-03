import { creerJournalMaison, RETENTION_MAISON } from './activite-maison.js';
import { creerStockageLampes } from '../../supervision/lampes.js';

const TITRES = ['Lumières', 'Appareils', 'Atelier'];
export const APPAREILS_ACTIVITE = {
  appletv: ['Apple TV', 1], imprimante: ['Imprimante HP', 1], playstation: ['PlayStation', 1],
  xbox: ['Xbox', 1], freebox: ['Freebox', 1],
};
export const idHistoriqueMaisonValide = (id) => typeof id === 'string'
  && (/^[0-9a-f]{24}$/.test(id) || Object.hasOwn(APPAREILS_ACTIVITE, id));
const ETATS = {
  on: 'Allumé', off: 'Éteint', available: 'Joignable', online: 'En ligne', offline: 'Hors ligne',
  idle: 'Au repos', playing: 'En lecture', paused: 'En pause', standby: 'En veille',
  printing: 'Impression en cours', preheating: 'Préchauffage', drying: 'Séchage en cours',
  finished: 'Terminé', stopped: 'Arrêté', error: 'En erreur', unavailable: 'Indisponible', unknown: 'Inconnu',
};
const etatSur = (etat) => typeof etat === 'string' && Object.hasOwn(ETATS, etat) ? etat : 'unknown';
const iso = (date) => date == null ? null : new Date(date).toISOString();
const groupes = () => TITRES.map((titre) => ({ titre, appareils: [] }));
const carte = (nom, etat, date) => ({ nom, etat, libelleEtat: ETATS[etat], dernierChangement: iso(date) });
const DEMO_DATE = Date.UTC(2026, 10, 24, 10);

export function demoActivite() {
  const liste = groupes();
  liste[0].appareils.push(carte('Lampe 1', 'on', DEMO_DATE), carte('Lampe 2', 'off', DEMO_DATE - 3600000));
  for (const [id, [nom, groupe]] of Object.entries(APPAREILS_ACTIVITE)) {
    const etat = { appletv: 'standby', imprimante: 'idle', playstation: 'offline', xbox: 'online', freebox: 'online' }[id];
    liste[groupe].appareils.push(carte(nom, etat, DEMO_DATE - 900000));
  }
  return { demo: true, groupes: liste };
}

export function creerStockageTableaux(db) {
  db.exec(`
    CREATE TABLE IF NOT EXISTS activite_tableaux (
      id TEXT PRIMARY KEY, groupe INTEGER NOT NULL, numero INTEGER,
      etat TEXT NOT NULL, observe INTEGER NOT NULL, changement INTEGER
    ) STRICT;
    CREATE TABLE IF NOT EXISTS activite_journal (
      id INTEGER PRIMARY KEY, date INTEGER NOT NULL, appareil TEXT NOT NULL,
      groupe INTEGER NOT NULL, avant TEXT NOT NULL, apres TEXT NOT NULL
    ) STRICT;
  `);
  function transaction(faire) {
    db.exec('BEGIN IMMEDIATE');
    try { const resultat = faire(); db.exec('COMMIT'); return resultat; }
    catch (e) { db.exec('ROLLBACK'); throw e; }
  }
  const maison = creerJournalMaison(db);
  const lampes = creerStockageLampes(db, transaction);
  const lire = db.prepare('SELECT * FROM activite_tableaux WHERE id=?');
  const lister = db.prepare('SELECT * FROM activite_tableaux ORDER BY numero, id');
  const ecrire = db.prepare(`INSERT INTO activite_tableaux VALUES (?, ?, ?, ?, ?, ?)
    ON CONFLICT(id) DO UPDATE SET etat=excluded.etat, observe=excluded.observe, changement=excluded.changement`);
  const ajouter = db.prepare('INSERT INTO activite_journal (date,appareil,groupe,avant,apres) VALUES (?, ?, ?, ?, ?)');
  const nettoyer = db.prepare('DELETE FROM activite_journal WHERE id NOT IN (SELECT id FROM activite_journal ORDER BY date DESC,id DESC LIMIT 200)');
  const journal = db.prepare('SELECT * FROM activite_journal ORDER BY date DESC,id DESC LIMIT 200');
  const supprimerLampe = db.prepare('DELETE FROM activite_tableaux WHERE groupe=0 AND observe < ?');
  const nom = (p) => p.groupe === 0 ? 'Lampe ' + p.numero : APPAREILS_ACTIVITE[p.id]?.[0];
  function enregistrer(observations, date) {
    if (!Number.isSafeInteger(date) || date < 86_400_000 || date > 8_640_000_000_000_000 || !observations) return;
    const relevesLampes = (Array.isArray(observations.lampes) ? observations.lampes : []).slice(0, 128)
      .filter((l) => typeof l?.id === 'string' && /^(?:hue|aidot):[a-z0-9_.:-]{1,99}$/i.test(l.id))
      .map(({ id, etat }) => ({ id, etat: ['on', 'off'].includes(etat) ? etat : 'indisponible' }));
    const dateLampes = observations.dateLampes ?? date;
    if (relevesLampes.length) lampes.enregistrer(dateLampes, relevesLampes);
    transaction(() => {
      supprimerLampe.run(date - 30 * 86_400_000);
      const slots = new Set(lister.all().filter((r) => r.groupe === 0).map((r) => r.numero));
      function noter(id, groupe, numero, etat, observation, changementLampe) {
        const avant = lire.get(id);
        if (avant && observation <= avant.observe) return;
        const differe = avant && avant.etat !== etat;
        ecrire.run(id, groupe, numero, etat, observation, groupe === 0 ? changementLampe : differe ? observation : avant?.changement ?? null);
        if (differe) {
          const titre = nom({ id, groupe, numero });
          ajouter.run(observation, titre, groupe, avant.etat, etat);
          if (groupe !== 0 && avant.observe >= observation - RETENTION_MAISON) {
            maison.appareil(id, titre, etat, ETATS[etat], { etat: avant.etat, date: avant.observe }, observation);
          }
        }
      }
      const friseLampes = new Map(relevesLampes.length
        ? lampes.frise(dateLampes).lampes.map((lampe) => [lampe.id, lampe.dernierChangement]) : []);
      const vus = new Set();
      for (const lampe of relevesLampes) {
        if (vus.has(lampe.id)) continue;
        vus.add(lampe.id);
        const numero = lire.get(lampe.id)?.numero ?? Array.from({ length: 12 }, (_, i) => i + 1).find((i) => !slots.has(i));
        if (!numero) continue;
        slots.add(numero);
        noter(lampe.id, 0, numero, lampe.etat === 'indisponible' ? 'unavailable' : lampe.etat, dateLampes, friseLampes.get(lampe.id) ?? null);
      }
      for (const [id, [, groupe]] of Object.entries(APPAREILS_ACTIVITE)) {
        if (!observations.appareils || !Object.hasOwn(observations.appareils, id)) continue;
        const valeur = observations.appareils[id];
        if (valeur != null || lire.get(id)) noter(id, groupe, null, etatSur(valeur), date, null);
      }
      nettoyer.run();
      maison.purger(date);
    });
  }

  return {
    enregistrer, maison,
    friseLampes: lampes.frise,
    tableaux() {
      const liste = groupes();
      const releves = lister.all();
      if (!releves.length) return demoActivite();
      for (const r of releves.filter((r) => r.groupe === 0)) liste[0].appareils.push(carte(nom(r), etatSur(r.etat), r.changement));
      for (const [id, [nom, groupe]] of Object.entries(APPAREILS_ACTIVITE)) {
        const r = lire.get(id);
        liste[groupe].appareils.push(carte(nom, etatSur(r?.etat), r?.changement));
      }
      return { demo: false, groupes: liste };
    },
    journal: () => journal.all().map((r) => ({
      quand: iso(r.date), appareil: r.appareil, groupe: TITRES[r.groupe], avant: ETATS[etatSur(r.avant)], apres: ETATS[etatSur(r.apres)],
    })),
  };
}
