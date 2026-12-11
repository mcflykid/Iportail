// « Ce qui sort de l’ordinaire » : repères calculés sur le serveur, sans aucun service extérieur.
// Pour chaque mesure et chaque heure de la journée (heure de Paris) : moyenne et variance glissantes. Une valeur est
// signalée quand elle dépasse nettement l’habitude trois relevés de suite. La base reste bornée : 200 séries au plus
// (24 × 3 nombres chacune) et 200 épisodes sur 7 jours.

const JOUR = 86_400_000;
export const MAX_SERIES = 200;
export const MAX_EPISODES = 200;
const RETENTION_EPISODES = 7 * JOUR;
const RETENTION_SERIES = 30 * JOUR;
// Sept jours d’apprentissage : douze relevés par heure et par jour.
export const APPRENTISSAGE = 7 * 12;
const MEMOIRE = 14 * 12;   // au-delà, les anciens relevés pèsent de moins en moins
const SUITE = 3;
const PAS_MAX = 2 * 5 * 60_000;   // au-delà, le relevé précédent ne compte plus comme « juste avant »
const HEURE = new Intl.DateTimeFormat('fr-FR', { timeZone: 'Europe/Paris', hour: '2-digit', hourCycle: 'h23' });
const NOM_CONTENEUR = /^[a-zA-Z0-9][a-zA-Z0-9_.-]{0,127}$/;

// Écart minimal qui mérite d’être montré, selon l’unité : sans lui, une mesure très régulière signalerait un rien.
const FAMILLES = [
  { motif: /^(?:cpu|memoire)$/, plancher: 20 },
  { motif: /^(?:temperature|t_[a-z0-9]+)$/, plancher: 5 },
  { motif: /^(?:reception|emission|disqueLecture|disqueEcriture|dl_[a-z0-9]+|de_[a-z0-9]+)$/, plancher: 5_000_000 },
];
const famille = (nom) => FAMILLES.find((f) => f.motif.test(nom));

const vide = () => ({ suite: 0, debut: null, vu: 0, heures: Array.from({ length: 24 }, () => [0, 0, 0]) });

// Fait avancer une série d’un relevé. Pure : renvoie { etat, hors, habituel } sans toucher à l’entrée.
export function avancer(precedent, valeur, date, plancher) {
  const etat = precedent ? structuredClone(precedent) : vide();
  const continu = date - etat.vu <= PAS_MAX;
  const heure = Number.parseInt(HEURE.format(date), 10);
  const [n, moyenne, variance] = etat.heures[heure];
  const marge = Math.max(3 * Math.sqrt(variance), plancher);
  const appris = n >= APPRENTISSAGE;
  const hors = appris && valeur - moyenne > marge;
  // Pendant un écart, l’habitude est figée : un incident ne devient pas « normal ». S’il dure plus d’une journée,
  // c’est un changement durable et l’apprentissage reprend.
  // « Depuis » ne repart de zéro qu’après une journée entière sans aucun écart : certaines heures reviennent
  // dans la norme avant les autres.
  if (hors) {
    if (!(date - etat.dernierEcart <= JOUR)) etat.premierEcart = date;
    etat.dernierEcart = date;
  }
  if (!hors || date - etat.premierEcart >= JOUR) {
    const poids = 1 / Math.min(n + 1, MEMOIRE);
    const delta = valeur - moyenne;
    etat.heures[heure] = [Math.min(n + 1, MEMOIRE), arrondi(moyenne + poids * delta),
      arrondi((1 - poids) * (variance + poids * delta * delta))];
  }
  etat.suite = hors ? (continu ? etat.suite : 0) + 1 : 0;
  if (!hors) etat.debut = null;
  else if (etat.suite === 1) etat.debut = date;
  etat.vu = date;
  return { etat, hors: etat.suite >= SUITE, habituel: appris ? { bas: arrondi(Math.max(0, moyenne - Math.sqrt(variance))), haut: arrondi(moyenne + Math.sqrt(variance)) } : null };
}

function arrondi(v) { return Math.round(v * 100) / 100; }

export function creerStockageAnomalies(db) {
  db.exec(`
    CREATE TABLE IF NOT EXISTS anomalies_series (
      nom TEXT PRIMARY KEY CHECK(length(nom) <= 140), etat TEXT NOT NULL CHECK(length(etat) <= 4096), vu INTEGER NOT NULL
    ) STRICT;
    CREATE TABLE IF NOT EXISTS anomalies_episodes (
      nom TEXT NOT NULL CHECK(length(nom) <= 140), debut INTEGER NOT NULL, fin INTEGER NOT NULL,
      pic REAL NOT NULL, bas REAL, haut REAL, PRIMARY KEY (nom, debut)
    ) STRICT, WITHOUT ROWID;
  `);
  const lire = db.prepare('SELECT etat FROM anomalies_series WHERE nom=?');
  const compter = db.prepare('SELECT count(*) AS n FROM anomalies_series');
  const sauver = db.prepare(`INSERT INTO anomalies_series VALUES (?, ?, ?)
    ON CONFLICT(nom) DO UPDATE SET etat=excluded.etat, vu=excluded.vu`);
  const noter = db.prepare(`INSERT INTO anomalies_episodes VALUES (?, ?, ?, ?, ?, ?)
    ON CONFLICT(nom, debut) DO UPDATE SET fin=excluded.fin, pic=MAX(pic, excluded.pic)`);
  const purgerSeries = db.prepare('DELETE FROM anomalies_series WHERE vu < ?');
  const purgerEpisodes = db.prepare('DELETE FROM anomalies_episodes WHERE fin < ?');
  const bornerEpisodes = db.prepare(`DELETE FROM anomalies_episodes WHERE (nom, debut) IN (
    SELECT nom, debut FROM anomalies_episodes ORDER BY fin DESC, nom, debut LIMIT -1 OFFSET ${MAX_EPISODES})`);

  function serie(nom) {
    const ligne = lire.get(nom);
    if (!ligne) return null;
    try {
      const etat = JSON.parse(ligne.etat);
      return Array.isArray(etat?.heures) && etat.heures.length === 24 ? etat : null;
    } catch { return null; }
  }

  // Appelée dans la transaction du cycle de relevé. `conteneurs` : [[nom, état Docker], …].
  return function observer(date, mesures, conteneurs) {
    purgerSeries.run(date - RETENTION_SERIES);
    purgerEpisodes.run(date - RETENTION_EPISODES);
    let places = MAX_SERIES - compter.get().n;
    const retenir = (nom, precedent, etat) => {
      if (!precedent) {
        if (places <= 0) return false;
        places -= 1;
      }
      sauver.run(nom, JSON.stringify(etat), date);
      return true;
    };
    for (const [nom, valeur] of Object.entries(mesures ?? {})) {
      const regle = famille(nom);
      // Une mesure absente n’est pas un zéro : la série attend, et la suite en cours est rompue par le trou.
      if (!regle || typeof valeur !== 'number' || !Number.isFinite(valeur)) continue;
      const precedent = serie(nom);
      const { etat, hors, habituel } = avancer(precedent, valeur, date, regle.plancher);
      if (retenir(nom, precedent, etat) && hors) noter.run(nom, etat.debut, date, valeur, habituel.bas, habituel.haut);
    }
    // Conteneur vu « en redémarrage » à deux relevés de suite : il tourne en boucle. Pas d’apprentissage nécessaire.
    for (const [nom, etatDocker] of Array.isArray(conteneurs) ? conteneurs.slice(0, MAX_SERIES) : []) {
      if (typeof nom !== 'string' || !NOM_CONTENEUR.test(nom)) continue;
      const cle = 'conteneur:' + nom;
      const precedent = serie(cle);
      if (etatDocker !== 'restarting' && !precedent) continue;
      const etat = precedent ?? vide();
      const enBoucle = etatDocker === 'restarting';
      etat.suite = enBoucle ? (date - etat.vu <= PAS_MAX ? etat.suite : 0) + 1 : 0;
      if (etat.suite === 1) etat.debut = date;
      etat.vu = date;
      if (retenir(cle, precedent, etat) && etat.suite >= 2) noter.run(cle, etat.debut, date, etat.suite, null, null);
    }
    bornerEpisodes.run();
  };
}

// Lecture seule : épisodes des 7 derniers jours et avancement de l’apprentissage.
export function lireAnomalies(db, maintenant) {
  const present = db.prepare("SELECT 1 FROM sqlite_master WHERE type='table' AND name='anomalies_episodes'").get();
  if (!present) return { episodes: [], series: 0, appris: false };
  const lignes = db.prepare(`SELECT nom, debut, fin, pic, bas, haut FROM anomalies_episodes
    WHERE fin >= ? ORDER BY fin DESC, nom LIMIT 50`).all(maintenant - RETENTION_EPISODES);
  const series = db.prepare("SELECT etat FROM anomalies_series WHERE nom NOT LIKE 'conteneur:%' LIMIT ?").all(MAX_SERIES);
  const appris = series.some(({ etat }) => {
    try { return JSON.parse(etat).heures.some(([n]) => n >= APPRENTISSAGE); } catch { return false; }
  });
  return {
    series: series.length, appris,
    episodes: lignes.map(({ nom, debut, fin, pic, bas, haut }) => ({
      nom, debut, fin, pic, habituel: bas === null ? null : { bas, haut }, enCours: maintenant - fin <= PAS_MAX,
    })),
  };
}

const LIBELLES = {
  cpu: ['Processeur', '%'], memoire: ['Mémoire', '%'], temperature: ['Température du processeur', '°C'],
  reception: ['Réception réseau', 'o/s'], emission: ['Émission réseau', 'o/s'],
  disqueLecture: ['Lecture disque', 'o/s'], disqueEcriture: ['Écriture disque', 'o/s'],
};
const PAR_DISQUE = { t: ['température', '°C'], dl: ['lecture', 'o/s'], de: ['écriture', 'o/s'] };

// Remplace les noms internes par des libellés ; les disques gardent la position affichée ailleurs, sans nom d’appareil.
export function presenterAnomalies({ episodes, ...reste }, disques = []) {
  return { ...reste, episodes: episodes.map(({ nom, ...episode }) => {
    if (nom.startsWith('conteneur:')) return { ...episode, id: nom, type: 'conteneur', libelle: nom.slice(10), unite: null };
    const [, genre, dev] = /^(t|dl|de)_(.+)$/.exec(nom) ?? [];
    const position = disques.findIndex((d) => d.dev === dev) + 1;
    const [libelle, unite] = genre ? [(position ? 'Disque ' + position : 'Disque retiré') + ' · ' + PAR_DISQUE[genre][0], PAR_DISQUE[genre][1]]
      : LIBELLES[nom] ?? ['Mesure', null];
    return { ...episode, id: nom, type: 'mesure', libelle, unite };
  }) };
}

// Pour le bilan : un nombre seul, jamais le nom d’une mesure ou d’un conteneur.
export const compterEpisodes = (db, depuis) => db.prepare('SELECT count(*) AS n FROM anomalies_episodes WHERE fin > ?').get(depuis).n;
