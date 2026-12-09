import { lstatSync, realpathSync } from 'node:fs';
import { relative, resolve, sep } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { pathToFileURL } from 'node:url';

export const CLE_ABONNEMENTS = 'ACTUALITES_ABONNEMENTS';
const LIMITE_ABONNEMENTS = 512 * 1024;
const LIMITE_ENCODEE = Math.ceil(LIMITE_ABONNEMENTS / 3) * 4;
const objet = valeur => valeur !== null && typeof valeur === 'object' && !Array.isArray(valeur);
const taille = (valeur, max) => typeof valeur === 'string' && valeur.length <= max;
const entier = valeur => Number.isSafeInteger(valeur) && valeur > 0;
const bit = valeur => valeur === 0 || valeur === 1;
const idUrl = (v) => {
  if (!taille(v, 2048) || /[\u0000-\u001f\u007f]/.test(v)) return false;
  try {
    const url = new URL(v);
    return ['http:', 'https:'].includes(url.protocol) && !url.username && !url.password;
  } catch { return false; }
};

function valide(etat) {
  return objet(etat) && etat.v === 1 && Array.isArray(etat.flux) && etat.flux.length <= 100 &&
    etat.flux.every(f => objet(f) && entier(f.id) && idUrl(f.url) && taille(f.titre, 100) &&
      taille(f.categorie, 100) && bit(f.visible) && bit(f.suspendu) && (f.articleComplet === undefined || f.articleComplet === 0) &&
      (f.position === null || (Number.isSafeInteger(f.position) && f.position >= 0))) &&
    new Set(etat.flux.map(f => f.id)).size === etat.flux.length &&
    new Set(etat.flux.map(f => f.url)).size === etat.flux.length &&
    Array.isArray(etat.categories) && etat.categories.length <= 100 &&
    etat.categories.every(c => objet(c) && taille(c.nom, 100) && bit(c.masquee)) &&
    new Set(etat.categories.map(c => c.nom)).size === etat.categories.length &&
    Array.isArray(etat.vues) && etat.vues.length <= 20 &&
    etat.vues.every(v => objet(v) && /^[a-f0-9]{32}$/.test(v.id ?? '') && taille(v.nom, 60) &&
      ['tous', 'non-lus', 'favoris'].includes(v.filtre) && (v.source === null || entier(v.source)) &&
      (v.categorie === null || taille(v.categorie, 100)) && taille(v.recherche, 100)) &&
    new Set(etat.vues.map(v => v.id)).size === etat.vues.length;
}

export function lireAbonnements(valeur) {
  if (typeof valeur !== 'string' || valeur.length > LIMITE_ENCODEE) return;
  const contenu = Buffer.from(valeur, 'base64');
  try {
    if (contenu.length > LIMITE_ABONNEMENTS || contenu.toString('base64') !== valeur) return;
    const etat = JSON.parse(contenu.toString('utf8'));
    if (valide(etat)) return etat;
  } catch { /* Les appelants signalent une configuration indisponible. */ }
  finally { contenu.fill(0); }
}

export const ABONNEMENTS_COFFRE = Object.freeze({ limite: LIMITE_ENCODEE, valider: lireAbonnements });

export const encoderAbonnements = etat => Buffer.from(JSON.stringify(etat)).toString('base64');

// « articleComplet: 0 » n’apparaît que si l’utilisateur a désactivé l’article complet (#872) : une configuration
// sans ce choix garde exactement le même encodage qu’avant, et une ancienne base sans la colonne reste lisible.
export function releverAbonnements(db, vues, lireAdresse) {
  const choix = db.prepare("SELECT 1 FROM pragma_table_info('flux') WHERE name = 'article_complet'").get() ? ', article_complet' : '';
  const flux = db.prepare(`SELECT id, url, titre, categorie, visible, suspendu, position${choix}
    FROM flux WHERE supprime IS NULL ORDER BY id LIMIT 101`).all();
  for (const f of flux) {
    if (f.article_complet === 0) f.articleComplet = 0;
    delete f.article_complet;
  }
  if (lireAdresse) for (const f of flux) f.url = lireAdresse(f.url);
  const categories = db.prepare(`SELECT nom, masquee FROM categories
    WHERE nom IN (SELECT categorie FROM flux WHERE supprime IS NULL) ORDER BY nom LIMIT 101`).all();
  return { v: 1, flux, categories, vues };
}

function ouvrirBaseHistorique(chemin, wal) {
  const options = { readOnly: true };
  if (!wal) {
    // Sans journal à lire, éviter que SQLite crée des fichiers auxiliaires à l’aperçu.
    const uri = pathToFileURL(chemin);
    uri.searchParams.set('immutable', '1');
    try { return new DatabaseSync(uri, options); }
    catch (e) {
      // Node 22.13 accepte le chemin en chaîne de caractères.
      if (e.code !== 'ERR_INVALID_ARG_TYPE') throw e;
    }
  }
  return new DatabaseSync(chemin, options);
}

export function abonnementsHistoriquesEnConflit(dossier, fichier, valeur) {
  const lireStat = chemin => lstatSync(chemin, { throwIfNoEntry: false });
  try {
    const base = lireStat(fichier);
    if (!base) return false;
    const local = relative(dossier, fichier);
    const chemin = realpathSync(fichier);
    if (!local || local.split(sep).includes('..') || chemin !== resolve(realpathSync(dossier), local)) return true;
    const wal = lireStat(fichier + '-wal'), shm = lireStat(fichier + '-shm');
    if (Boolean(wal) !== Boolean(shm) || lireStat(fichier + '-journal') ||
        [base, wal, shm].some(f => f && (!f.isFile() || f.nlink !== 1 || f.dev !== base.dev || (f.mode & 0o022)))) return true;
    const db = ouvrirBaseHistorique(chemin, wal);
    try {
      db.exec('PRAGMA trusted_schema = OFF; BEGIN');
      const migree = db.prepare("SELECT 1 FROM sqlite_schema WHERE type = 'table' AND name = 'configuration_coffre'").get() &&
        db.prepare('SELECT 1 FROM configuration_coffre WHERE id = 1').get();
      if (migree) return false;
      const ancien = releverAbonnements(db, db.prepare('SELECT * FROM vues ORDER BY rowid LIMIT 21').all());
      const utilise = ancien.flux.length || ancien.categories.length || ancien.vues.length;
      return Boolean(utilise && encoderAbonnements(ancien) !== valeur);
    } finally { db.close(); }
  } catch { return true; }
}
