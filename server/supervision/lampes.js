// Journal des états natifs des lampes, dans la base SQLite de supervision.
const JOUR = 86_400_000;
const MAX_LAMPES = 128;
const MAX_POINTS = 1000;
const ETATS = new Set(['on', 'off', 'indisponible']);
const ID = /^(?:hue:|aidot:|light\.)[a-z0-9_.:-]{1,99}$/i;

export function creerStockageLampes(db, transaction) {
  db.exec(`
    CREATE TABLE IF NOT EXISTS etats_lampes (
      id TEXT PRIMARY KEY, etat TEXT NOT NULL CHECK(etat IN ('on','off','indisponible')),
      observe INTEGER NOT NULL, changement INTEGER
    ) STRICT;
    CREATE TABLE IF NOT EXISTS changements_lampes (
      id TEXT NOT NULL, date INTEGER NOT NULL, etat TEXT NOT NULL CHECK(etat IN ('on','off','indisponible')),
      PRIMARY KEY (id, date)
    ) STRICT, WITHOUT ROWID;
  `);
  const lire = db.prepare('SELECT id, etat, observe, changement FROM etats_lampes WHERE id=?');
  const liste = db.prepare('SELECT id, changement FROM etats_lampes WHERE observe >= ? ORDER BY id LIMIT 128');
  const nombre = db.prepare('SELECT count(*) AS total FROM etats_lampes');
  const sauver = db.prepare(`INSERT INTO etats_lampes VALUES (?, ?, ?, ?)
    ON CONFLICT(id) DO UPDATE SET etat=excluded.etat, observe=excluded.observe, changement=excluded.changement`);
  const ajouter = db.prepare('INSERT INTO changements_lampes VALUES (?, ?, ?)');
  const premier = db.prepare(`SELECT date, etat FROM changements_lampes
    WHERE id=? AND date <= ? ORDER BY date DESC LIMIT 1`);
  const points = db.prepare(`SELECT date, etat FROM changements_lampes
    WHERE id=? AND date > ? AND date <= ? ORDER BY date LIMIT 1000`);
  const ancien = db.prepare(`DELETE FROM changements_lampes
    WHERE id=? AND date < COALESCE((SELECT max(date) FROM changements_lampes WHERE id=? AND date<=?), 0)`);
  const borner = db.prepare(`DELETE FROM changements_lampes WHERE id=? AND date <= COALESCE(
    (SELECT date FROM changements_lampes WHERE id=? ORDER BY date DESC LIMIT 1 OFFSET ${MAX_POINTS}), 0)`);
  const purgerPoints = db.prepare('DELETE FROM changements_lampes WHERE id IN (SELECT id FROM etats_lampes WHERE observe < ?)');
  const purgerEtats = db.prepare('DELETE FROM etats_lampes WHERE observe < ?');
  const dateValide = (date) => Number.isSafeInteger(date) && date > JOUR;

  function enregistrer(date, lampes) {
    if (!dateValide(date) || !Array.isArray(lampes)) throw new Error('Relevé des lampes invalide');
    transaction(() => {
      purgerPoints.run(date - 30 * JOUR);
      purgerEtats.run(date - 30 * JOUR);
      let total = nombre.get().total;
      for (const lampe of lampes.slice(0, MAX_LAMPES)) {
        const { id, etat } = lampe ?? {};
        if (typeof id !== 'string' || !ID.test(id) || !ETATS.has(etat)) continue;
        const avant = lire.get(id);
        if ((avant && date <= avant.observe) || (!avant && total >= MAX_LAMPES)) continue;
        if (!avant) total++;
        const change = avant && avant.etat !== etat;
        sauver.run(id, etat, date, change ? date : (avant?.changement ?? null));
        if (!avant || change) ajouter.run(id, date, etat);
        ancien.run(id, id, date - 2 * JOUR);
        borner.run(id, id);
      }
    });
  }

  function frise(fin = Date.now()) {
    if (!dateValide(fin)) throw new Error('Date de frise invalide');
    const debut = fin - JOUR;
    const lampes = liste.all(fin - 30 * JOUR).map(({ id, changement }) => {
      const avant = premier.get(id, debut);
      const releves = points.all(id, debut, fin);
      if (avant) releves.unshift({ date: debut, etat: avant.etat });
      const periodes = releves.flatMap(({ date, etat }, i) => {
        const depart = Math.floor(date / 1000), termine = Math.floor((releves[i + 1]?.date ?? fin) / 1000);
        return termine > depart ? [{ etat, debut: depart, fin: termine }] : [];
      });
      return { id, dernierChangement: changement !== null && changement <= fin ? changement : null, periodes };
    });
    return { debut, fin, lampes };
  }

  return { enregistrer, frise };
}
