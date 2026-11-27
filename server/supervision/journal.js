// Journal d’activité : de courtes lignes « ce qui s’est passé », regroupées par salon #logs.
// Les problèmes ne passent jamais ici (ils vont dans #alertes). Aucune adresse IP, aucun nom d’utilisateur,
// aucun secret : le texte vient d’une table fermée et seuls quelques détails validés (nom de conteneur, durée) y entrent.

export const INTERVALLE_JOURNAL = 10 * 60_000;       // au plus un message par groupe toutes les 10 minutes
const MAX_LIGNES_MESSAGE = 25;
const MAX_LIGNES_CONSERVEES = 300;
const CONSERVATION = 7 * 24 * 60 * 60_000;

export const GROUPES_JOURNAL = Object.freeze(['nexus', 'synology', 'anycubic']);
export const NOMS_GROUPES = Object.freeze({ nexus: 'Serveur', synology: 'DS1813+', anycubic: 'Anycubic Kobra S1' });

// Type fermé : groupe, pictogramme (un seul au plus) et libellé français.
export const TYPES_JOURNAL = Object.freeze({
  'connexion-admin': { groupe: 'nexus', emoji: '🔐', libelle: 'Serveur · Connexion administrateur réussie' },
  'nouvel-appareil': { groupe: 'nexus', emoji: '🆕', libelle: 'Réseau · Nouvel appareil détecté' },
  'conteneur-demarre': { groupe: 'nexus', emoji: '🔄', libelle: 'Serveur · Conteneur « {nom} » démarré' },
  'conteneur-arrete': { groupe: 'nexus', emoji: '⏹️', libelle: 'Serveur · Conteneur « {nom} » arrêté' },
  'lecture-demarree': { groupe: 'nexus', emoji: '▶️', libelle: 'Plex · Lecture démarrée' },
  'lecture-terminee': { groupe: 'nexus', emoji: '⏹️', libelle: 'Plex · Lecture terminée' },
  'sauvegarde-portail': { groupe: 'nexus', emoji: '💾', libelle: 'Sauvegarde du portail terminée' },
  'sauvegarde-homeassistant': { groupe: 'nexus', emoji: '💾', libelle: 'Sauvegarde de Home Assistant terminée' },
  'sauvegarde-synology': { groupe: 'synology', emoji: '💾', libelle: 'DS1813+ · Sauvegarde terminée' },
  'impression-demarree': { groupe: 'anycubic', emoji: '🖨️', libelle: 'Anycubic · Impression démarrée' },
  'impression-terminee': { groupe: 'anycubic', emoji: '✅', libelle: 'Anycubic · Impression terminée ({duree})' },
  'impression-arretee': { groupe: 'anycubic', emoji: '⏹️', libelle: 'Anycubic · Impression arrêtée' },
  'ace-sechage': { groupe: 'anycubic', emoji: '💧', libelle: 'Anycubic · Séchage de l’ACE 2 Pro démarré' },
});

const NOM_CONTENEUR = /^[A-Za-z0-9][A-Za-z0-9_.-]{0,63}$/;
const HEURE = new Intl.DateTimeFormat('fr-FR', { timeZone: 'Europe/Paris', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' });

export function formaterDuree(minutes) {
  if (!Number.isFinite(minutes) || minutes < 0 || minutes > 100_000) return null;
  const m = Math.round(minutes);
  return m >= 60 ? Math.floor(m / 60) + ' h ' + String(m % 60).padStart(2, '0') : m + ' min';
}

// Ne laisse passer ni adresse IP, ni URL, ni adresse e-mail, ni chemin de fichier.
const suspect = (texte) => /\b(?:\d{1,3}\.){3}\d{1,3}\b/.test(texte) || /:\/\//.test(texte) || texte.includes('@') || /(?:^|\s)(?:\/|~\/)/.test(texte);

// Renvoie { groupe, texte } ou null si le type est inconnu ou un détail invalide.
export function ligneJournal(type, detail = {}) {
  if (!Object.hasOwn(TYPES_JOURNAL, type)) return null;
  const { groupe, emoji, libelle } = TYPES_JOURNAL[type];
  let texte = libelle;
  if (texte.includes('{nom}')) {
    if (typeof detail.nom !== 'string' || !NOM_CONTENEUR.test(detail.nom) || suspect(detail.nom)) return null;
    texte = texte.replace('{nom}', detail.nom);
  }
  if (texte.includes('{duree}')) {
    const duree = formaterDuree(detail.minutes);
    texte = duree === null ? texte.replace(' ({duree})', '') : texte.replace('{duree}', duree);
  }
  return suspect(texte) ? null : { groupe, texte: emoji + ' ' + texte };
}

export function preparerJournal(db) {
  db.exec(`CREATE TABLE IF NOT EXISTS journal_activite (
    id INTEGER PRIMARY KEY AUTOINCREMENT, date INTEGER NOT NULL, groupe TEXT NOT NULL,
    type TEXT NOT NULL, texte TEXT NOT NULL CHECK(length(texte) <= 160), envoye INTEGER, valeur INTEGER
  ) STRICT;
  CREATE TABLE IF NOT EXISTS journal_conteneurs (nom TEXT PRIMARY KEY, actif INTEGER NOT NULL) STRICT`);
}

export function noterJournal(db, type, date, detail) {
  const ligne = ligneJournal(type, detail);
  if (!ligne || !Number.isSafeInteger(date)) return false;
  preparerJournal(db);
  const valeur = Number.isFinite(detail?.minutes) && detail.minutes >= 0 && detail.minutes <= 100_000 ? Math.round(detail.minutes) : null;
  db.prepare('INSERT INTO journal_activite (date, groupe, type, texte, valeur) VALUES (?, ?, ?, ?, ?)').run(date, ligne.groupe, type, ligne.texte, valeur);
  return true;
}

export function purgerJournal(db, maintenant) {
  preparerJournal(db);
  db.prepare('DELETE FROM journal_activite WHERE date <= ?').run(maintenant - CONSERVATION);
  db.prepare(`DELETE FROM journal_activite WHERE id NOT IN (SELECT id FROM journal_activite ORDER BY id DESC LIMIT ${MAX_LIGNES_CONSERVEES})`).run();
}

export function compterJournal(db, type, depuis) {
  preparerJournal(db);
  return db.prepare('SELECT count(*) AS n FROM journal_activite WHERE type=? AND date > ?').get(type, depuis).n;
}

export function dernieresImpressions(db, depuis) {
  preparerJournal(db);
  return db.prepare(`SELECT date, type, valeur AS minutes FROM journal_activite
    WHERE type IN ('impression-terminee','impression-arretee') AND date > ? ORDER BY date DESC LIMIT 5`).all(depuis);
}

// Regroupe les lignes en attente d’un groupe en un seul message, au plus toutes les 10 minutes.
// Renvoie { contenu, ids } ou null s’il n’y a rien à dire ou s’il est trop tôt.
export function lotJournal(db, groupe, maintenant, dernierEnvoi) {
  preparerJournal(db);
  // Une ligne vieille de plus de 12 h n’a plus d’intérêt (journal éteint puis rallumé, salon absent…).
  db.prepare('UPDATE journal_activite SET envoye=? WHERE groupe=? AND envoye IS NULL AND date <= ?').run(maintenant, groupe, maintenant - 12 * 3_600_000);
  if (Number.isFinite(dernierEnvoi) && maintenant - dernierEnvoi < INTERVALLE_JOURNAL) return null;
  const lignes = db.prepare('SELECT id, date, texte FROM journal_activite WHERE groupe=? AND envoye IS NULL ORDER BY id LIMIT ?')
    .all(groupe, MAX_LIGNES_MESSAGE);
  if (!lignes.length) return null;
  const corps = lignes.map(({ date, texte }) => HEURE.format(date) + ' · ' + texte);
  const contenu = ['Journal d’activité · ' + NOMS_GROUPES[groupe], ...corps].join('\n').slice(0, 1800);
  return { contenu, ids: lignes.map(({ id }) => id) };
}

export function marquerJournalEnvoye(db, ids, date) {
  const marquer = db.prepare('UPDATE journal_activite SET envoye=? WHERE id=?');
  for (const id of ids) marquer.run(date, id);
}

// Compare l’état des conteneurs au relevé précédent. Le premier relevé sert d’état de départ, sans ligne.
export function changementsConteneurs(db, conteneurs) {
  preparerJournal(db);
  const liste = (Array.isArray(conteneurs) ? conteneurs : []).filter(([nom]) => typeof nom === 'string' && NOM_CONTENEUR.test(nom)).slice(0, 200)
    .map(([nom, etat]) => [nom, etat === 'running' ? 1 : 0]);
  if (!liste.length) return [];
  const avant = new Map(db.prepare('SELECT nom, actif FROM journal_conteneurs').all().map(({ nom, actif }) => [nom, actif]));
  const changements = [];
  if (avant.size) {
    for (const [nom, actif] of liste) {
      if (avant.has(nom) && avant.get(nom) !== actif) changements.push({ type: actif ? 'conteneur-demarre' : 'conteneur-arrete', nom });
    }
  }
  db.exec('DELETE FROM journal_conteneurs');
  const ajouter = db.prepare('INSERT INTO journal_conteneurs VALUES (?, ?)');
  for (const [nom, actif] of liste) ajouter.run(nom, actif);
  return changements.slice(0, 10);
}
