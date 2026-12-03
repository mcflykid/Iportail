// Journal privé des ouvertures du portail et des connexions. Seuls des champs identifiés sont conservés.
// Le journal n’est pas effaçable : aucune fonction ne supprime ni ne modifie une ligne, hormis la purge automatique
// des lignes de plus de 7 jours. Chaque ligne est chaînée à la précédente par un HMAC dont la clé et l’ancrage
// glissant vivent hors de la base (dans le coffre sur le serveur) : une ligne modifiée, retirée ou réordonnée
// directement dans le fichier est détectée. Voir docs/journal-connexions.md.
import { DatabaseSync } from 'node:sqlite';
import { openSync, closeSync, existsSync, fchmodSync, readFileSync, writeFileSync, renameSync, rmSync } from 'node:fs';
import { createHash, createHmac, createSecretKey, randomBytes } from 'node:crypto';
import { isIP } from 'node:net';
import { isUtf8 } from 'node:buffer';
import { ipClient, adresseDuTunnel } from '../securite.js';

const JOUR = 86_400_000;
export const RETENTION_JOURNAL = 7 * JOUR;
export const EVENEMENTS_JOURNAL = Object.freeze(['visite', 'connexion', 'refus', 'blocage', 'deconnexion', 'effacement', 'alteration', 'saturation', 'reglage']);
const EVENEMENTS = EVENEMENTS_JOURNAL;
const METHODES = ['mot-de-passe', 'double', 'local'];
const local = ip => /^(?:127\.|10\.|192\.168\.|172\.(?:1[6-9]|2\d|3[01])\.|169\.254\.|::1$|f[cd][\da-f]{2}:|fe[89ab][\da-f]:)/i.test(ip);
const vide = 'Inconnu';
const cleRecherche = texte => texte.normalize('NFD').replace(/\p{M}/gu, '').toLowerCase();
function libelleGeo(valeur) {
  if (typeof valeur !== 'string' || valeur.length > 240) return '';
  let nom;
  try { nom = decodeURIComponent(valeur); } catch { return ''; }
  // Node représente les octets d’un en-tête par des caractères latin1. Le tunnel peut y envoyer du texte UTF-8.
  if (/^[\x00-\xff]+$/.test(nom)) {
    const octets = Buffer.from(nom, 'latin1');
    if (isUtf8(octets)) nom = octets.toString('utf8');
  }
  return /^[\p{L}\p{M}\d .’'()-]{1,65}$/u.test(nom) ? nom.trim() : '';
}

export function decrireConnexion(req, confiance) {
  const ip = ipClient(req, confiance).replace(/^::ffff:/i, '').split('%')[0];
  const ua = String(req.headers['user-agent'] || '').slice(0, 768);
  const clients = [['Edge', /(?:EdgA?|EdgiOS)\/(\d{1,3})/], ['Firefox', /(?:Firefox|FxiOS)\/(\d{1,3})/],
    ['Opera', /(?:OPR|Opera)\/(\d{1,3})/], ['Chrome', /(?:Chrome|CriOS)\/(\d{1,3})/], ['Safari', /Version\/(\d{1,3})[^\n]+Safari\//]];
  const client = clients.find(([, motif]) => motif.test(ua));
  const appareils = [['iPhone', /iPhone/], ['iPad', /iPad/], ['Téléphone Android', /Android.*Mobile/],
    ['Appareil Android', /Android/], ['Chromebook', /CrOS/], ['Ordinateur Windows', /Windows NT/],
    ['Mac', /Macintosh/], ['Ordinateur Linux', /X11|Linux/]];
  const systemes = [['iOS', /iPhone OS (\d+)/], ['iPadOS', /CPU OS (\d+)/], ['Android', /Android (\d+)/],
    ['Windows', /Windows NT/], ['macOS', /Mac OS X/], ['ChromeOS', /CrOS/], ['Linux', /Linux/]];
  const os = systemes.find(([,motif])=>motif.test(ua)), version = os?.[1].exec(ua)?.[1];
  const safariBureauApple = client?.[0] === 'Safari' && /Macintosh/.test(ua) && !/iPhone|iPad/.test(ua);
  const tunnel = Boolean(adresseDuTunnel(req, confiance));
  const pays = tunnel && /^[A-Z]{2}$/.test(req.headers['cf-ipcountry']) && req.headers['cf-ipcountry'] !== 'XX' ? req.headers['cf-ipcountry'] : '';
  return { ip: isIP(ip) ? ip : '', appareil: safariBureauApple ? 'Mac ou iPad' : appareils.find(([,m]) => m.test(ua))?.[0] || vide,
    navigateur: client ? client[0] + ' ' + client[1].exec(ua)[1] : vide, systeme: safariBureauApple ? 'macOS ou iPadOS' : os ? [os[0],version].filter(Boolean).join(' ') : vide,
    origine: tunnel ? 'tunnel' : local(ip) ? 'local' : isIP(ip) ? 'direct' : '', pays,
    ville: tunnel ? libelleGeo(req.headers['cf-ipcity']) : '', region: tunnel ? libelleGeo(req.headers['cf-region']) : '' };
}

// Événements qui intéressent le propriétaire à son retour : les visites et déconnexions n’en font pas partie.
export const EVENEMENTS_NOTABLES = Object.freeze(['connexion', 'refus', 'blocage', 'effacement', 'alteration', 'saturation', 'reglage']);
const SYSTEME = new Set(['alteration', 'saturation']);
// Budgets séparés : visites anonymes, échecs de connexion et tentatives d’effacement (possibles sans session) ne puisent
// pas dans la même réserve ; une rafale bon marché de l’une ne fait pas perdre le détail des autres. Au-delà d’un
// budget, les événements sont regroupés, jamais évincés. Les connexions réussies et déconnexions exigent une vraie
// authentification : elles restent toujours détaillées, comme les constats du journal (altération, saturation).
// Un changement de réglage sensible (alertes réduites) a son propre budget.
const FAMILLES = { visite: 'visites', refus: 'echecs', blocage: 'echecs', effacement: 'effacements', reglage: 'reglages' };
const GENESE = '0'.repeat(64);
const HEX64 = /^[0-9a-f]{64}$/;
const HEURE = 3_600_000;
const TRANCHE_REGROUPEMENT = 300_000;
// Par heure : 400 lignes détaillées de visites, 200 d’échecs et 100 de tentatives d’effacement, puis une ligne par type
// et par tranche de 5 minutes.
// Au pire environ 110 000 lignes en 7 jours, hors connexions. Au-delà du plafond, rien n’est supprimé : les visites et
// les échecs ne forment plus qu’une ligne par type et par heure, et le journal signale sa saturation.
export const BUDGETS_JOURNAL = Object.freeze({ visites: 400, echecs: 200, effacements: 100, reglages: 60 });
const JOURS_APPAREIL_CONNU = 30, MAX_APPAREILS = 256;
export const MAXIMUM_LIGNES_JOURNAL = 150_000;
const MAX_REPERES = 64;
const COLONNES = ['id', 'date', 'evenement', 'ip', 'appareil', 'navigateur', 'systeme', 'origine', 'pays', 'ville', 'region',
  'compte', 'entree', 'nombre', 'methode'];
const CHAMPS_CHAINE = [...COLONNES, 'repere'];
const SELECTION = COLONNES.join(', ');
// Les empreintes comparées ne sont pas des secrets (elles sont dans la base) : une égalité simple suffit.
const egal = (a, b) => typeof a === 'string' && a === b;
const contexteVide = { ip: '', appareil: '', navigateur: '', systeme: '', origine: '', pays: '', ville: '', region: '' };
const nombreFr = new Intl.NumberFormat('fr-FR', { maximumFractionDigits: 1 });

// Magasin d’ancrage par défaut (tests, outils) : un fichier voisin, privé. Le serveur passe un accès au coffre.
export function ancreFichier(chemin) {
  return {
    lire() { try { return readFileSync(chemin, 'utf8'); } catch { return undefined; } },
    ecrire(texte) {
      const temporaire = chemin + '.' + randomBytes(6).toString('hex') + '.tmp';
      writeFileSync(temporaire, texte, { mode: 0o600, flag: 'wx', flush: true });
      try { renameSync(temporaire, chemin); } catch (e) { rmSync(temporaire, { force: true }); throw e; }
    },
  };
}

function lireAncrage(texte) {
  if (typeof texte !== 'string' || texte.length > 4096) return null;
  let a;
  try { a = JSON.parse(texte); } catch { return null; }
  const entier = n => Number.isSafeInteger(n) && n >= 0;
  if (a?.v !== 1 || !HEX64.test(a.cle) || !HEX64.test(a.base) || !HEX64.test(a.derniere) ||
      !entier(a.baseId) || !entier(a.dernierId) || (a.reprise !== undefined && !entier(a.reprise)) ||
      (a.prochaineBase !== undefined && (!entier(a.prochaineBase?.id) || !HEX64.test(a.prochaineBase?.empreinte))) ||
      typeof (a.signale ?? '') !== 'string') return null;
  return a;
}

function decrireRupture({ id, nature }) {
  if (nature === 'modifiee') return `Ligne n° ${id} modifiée`;
  if (nature === 'manquante') return `Lignes supprimées avant la n° ${id}`;
  if (nature === 'fin') return `Lignes récentes supprimées (jusqu’à la n° ${id})`;
  return `Ancrage introuvable : lignes jusqu’à la n° ${id} non vérifiables`;
}

const empreinteLigne = (cle, precedente, l) => createHmac('sha256', cle).update(precedente + '\n' + JSON.stringify([l.id, l.date,
  l.evenement, l.ip, l.appareil, l.navigateur, l.systeme, l.origine, l.pays, l.ville, l.region, l.compte, l.entree, l.nombre,
  l.methode ?? '', l.repere ?? ''])).digest('hex');

// Relit les lignes (par identifiant croissant) depuis l’ancrage et renvoie les ruptures constatées. Aucune écriture.
function verifierLignes(lignes, a, cle) {
  const ruptures = [];
  let attendu = a.base, premiere = true, invérifiables = false, nombre = 0;
  let trouvee = a.dernierId <= a.baseId || (a.reprise ?? -1) >= a.dernierId;
  for (const ligne of lignes) {
    nombre++;
    if (a.reprise !== undefined && ligne.id <= a.reprise) { invérifiables = true; attendu = ligne.empreinte; premiere = false; continue; }
    const debutPurge = premiere && a.prochaineBase && ligne.id === a.prochaineBase.id && egal(ligne.precedente, a.prochaineBase.empreinte);
    if (!egal(ligne.precedente, attendu) && !debutPurge) ruptures.push({ id: ligne.id, nature: 'manquante' });
    else if (!egal(empreinteLigne(cle, ligne.precedente, ligne), ligne.empreinte)) ruptures.push({ id: ligne.id, nature: 'modifiee' });
    if (ligne.id === a.dernierId) trouvee = egal(ligne.empreinte, a.derniere);
    attendu = ligne.empreinte; premiere = false;
  }
  if (!trouvee) ruptures.push({ id: a.dernierId, nature: 'fin' });
  if (invérifiables) ruptures.unshift({ id: a.reprise, nature: 'ancrage' });
  return { ruptures, nombre };
}
const REQUETE_VERIFICATION = `SELECT ${SELECTION}, repere, precedente, empreinte FROM connexions ORDER BY id`;

// Vérification pour les outils : base ouverte en lecture seule, ancrage fourni tel quel. Ne crée ni ne modifie rien.
export function verifierJournalLectureSeule(fichier, texteAncrage) {
  if (!existsSync(fichier)) return { etat: 'absent', ruptures: [], nombre: 0 };
  const db = new DatabaseSync(fichier, { readOnly: true });
  try {
    const colonnes = new Set(db.prepare('PRAGMA table_info(connexions)').all().map(c => c.name));
    if (!colonnes.has('empreinte')) return { etat: 'non-scelle', ruptures: [], nombre: 0 };
    const a = lireAncrage(texteAncrage);
    const { n, debut, fin } = db.prepare('SELECT count(*) AS n, min(date) AS debut, max(date) AS fin FROM connexions').get();
    if (!a) return { etat: n ? 'altere' : 'intact', ruptures: n ? [{ id: 0, nature: 'ancrage' }] : [], nombre: n };
    const { ruptures, nombre } = verifierLignes(db.prepare(REQUETE_VERIFICATION).iterate(), a, createSecretKey(Buffer.from(a.cle, 'hex')));
    return { etat: ruptures.length ? 'altere' : 'intact', ruptures: ruptures.map(r => ({ ...r, texte: decrireRupture(r) })), nombre, debut, fin };
  } finally { db.close(); }
}

export function creerJournalConnexions(fichier, { horloge = Date.now, intervallePurge = 3_600_000, ancre = ancreFichier(fichier + '.ancre'),
  budgets = BUDGETS_JOURNAL, maximum = MAXIMUM_LIGNES_JOURNAL } = {}) {
  let db, minuterie, ancrage, dernier, cache, cleHmac, cleHex;
  const attente = new Map();
  const regroupes = new Map();          // débordements du budget, écrits à la fin de leur tranche ou à la lecture
  let budget = { heure: -1, visites: 0, echecs: 0, effacements: 0, reglages: 0 };
  let lignesEnBase = 0, derniereSaturation = 0, dernierePurge = -Infinity;

  const cle = () => {
    if (cleHex !== ancrage.cle) { cleHex = ancrage.cle; cleHmac = createSecretKey(Buffer.from(cleHex, 'hex')); }
    return cleHmac;
  };
  const empreinte = (precedente, ligne) => empreinteLigne(cle(), precedente, ligne);
  const sauverAncrage = () => {
    try { ancre.ecrire(JSON.stringify(ancrage)); return true; }
    catch { return false; }        // ancrage en retard : les lignes suivantes restent vérifiables par la chaîne
  };
  const derniereLigne = b => b.prepare('SELECT id, empreinte FROM connexions ORDER BY id DESC LIMIT 1').get();
  const depuisBase = () => ({ id: ancrage.baseId, empreinte: ancrage.base });

  function base() {
    if (db) return db;
    // Le mode de openSync ne change pas les droits d'un ancien fichier : les IP et détails restent privés après restauration.
    const descripteur = openSync(fichier, 'a', 0o600);
    try { fchmodSync(descripteur, 0o600); } finally { closeSync(descripteur); }
    const nouvelle = new DatabaseSync(fichier);
    try {
      // lower() de SQLite ignore les majuscules accentuées dans les noms de villes et de régions.
      nouvelle.function('cle_recherche', { deterministic: true }, cleRecherche);
      // Un lecteur (outil de vérification, sauvegarde) peut tenir un verrou un instant : courte attente, puis le lot
      // reste en file et sera retenté. Jamais d’attente longue sur la boucle du serveur.
      nouvelle.exec('PRAGMA busy_timeout = 200');
      nouvelle.exec(`CREATE TABLE IF NOT EXISTS connexions (
        id INTEGER PRIMARY KEY, date INTEGER NOT NULL, evenement TEXT NOT NULL, ip TEXT NOT NULL,
        appareil TEXT NOT NULL, navigateur TEXT NOT NULL, systeme TEXT NOT NULL, origine TEXT NOT NULL,
        pays TEXT NOT NULL, ville TEXT NOT NULL, region TEXT NOT NULL, compte TEXT NOT NULL, entree TEXT NOT NULL, nombre INTEGER NOT NULL) STRICT;
        CREATE TABLE IF NOT EXISTS reperes (cle TEXT PRIMARY KEY, dernier_id INTEGER NOT NULL, date INTEGER NOT NULL) STRICT;
        CREATE TABLE IF NOT EXISTS appareils (cle TEXT PRIMARY KEY, vu INTEGER NOT NULL) STRICT`);
      nouvelle.exec('BEGIN IMMEDIATE');
      const colonnes = new Set(nouvelle.prepare('PRAGMA table_info(connexions)').all().map(c => c.name));
      // Les anciennes lignes restent lisibles. Leur méthode ne peut pas être déduite du réglage actuel.
      if (!colonnes.has('methode')) nouvelle.exec("ALTER TABLE connexions ADD COLUMN methode TEXT NOT NULL DEFAULT ''");
      if (!colonnes.has('repere')) nouvelle.exec("ALTER TABLE connexions ADD COLUMN repere TEXT NOT NULL DEFAULT ''");
      if (!colonnes.has('precedente')) nouvelle.exec('ALTER TABLE connexions ADD COLUMN precedente TEXT');
      if (!colonnes.has('empreinte')) nouvelle.exec('ALTER TABLE connexions ADD COLUMN empreinte TEXT');
      nouvelle.exec('CREATE INDEX IF NOT EXISTS connexions_date ON connexions(date)');
      nouvelle.exec('COMMIT');
      initialiserChaine(nouvelle);
    } catch (e) { try { nouvelle.exec('ROLLBACK'); } catch { /* aucune transaction ouverte */ } nouvelle.close(); throw e; }
    db = nouvelle;
    const debutHeure = Math.floor(horloge() / HEURE);
    // Les lignes déjà écrites cette heure-ci comptent dans le budget, sans oublier celles notées avant l’ouverture.
    const compter = types => db.prepare(`SELECT count(*) AS n FROM connexions WHERE date >= ? AND evenement IN (${types.map(() => '?').join(', ')})`)
      .get(debutHeure * HEURE, ...types).n;
    const courant = budget.heure === debutHeure ? budget : { visites: 0, echecs: 0, effacements: 0, reglages: 0 };
    budget = { heure: debutHeure, visites: Math.max(compter(['visite']), courant.visites),
      echecs: Math.max(compter(['refus', 'blocage']), courant.echecs), effacements: Math.max(compter(['effacement']), courant.effacements),
      reglages: Math.max(compter(['reglage']), courant.reglages) };
    lignesEnBase = db.prepare('SELECT count(*) AS n FROM connexions').get().n;
    signaler(verifierMaintenant());
    return db;
  }

  function initialiserChaine(b) {
    ancrage = lireAncrage(ancre.lire());
    const { total, scellees } = b.prepare('SELECT count(*) AS total, count(empreinte) AS scellees FROM connexions').get();
    if (!ancrage && scellees === 0) {
      // Première ouverture ou ancienne base : retrait des lignes de plus de 7 jours, puis scellement des lignes restantes.
      ancrage = { v: 1, cle: randomBytes(32).toString('hex'), base: GENESE, baseId: 0, dernierId: 0, derniere: GENESE, signale: '' };
      b.exec('BEGIN IMMEDIATE');
      try {
        if (total) {
          const jeune = b.prepare('SELECT min(id) AS id FROM connexions WHERE date >= ?').get(horloge() - RETENTION_JOURNAL).id;
          if (jeune === null) b.exec('DELETE FROM connexions');
          else b.prepare('DELETE FROM connexions WHERE id < ?').run(jeune);
        }
        const sceller = b.prepare('UPDATE connexions SET precedente = ?, empreinte = ? WHERE id = ?');
        let precedente = GENESE;
        for (const ligne of b.prepare(`SELECT ${SELECTION}, repere FROM connexions ORDER BY id`).iterate()) {
          const e = empreinte(precedente, ligne);
          sceller.run(precedente, e, ligne.id);
          ancrage.dernierId = ligne.id; ancrage.derniere = precedente = e;
        }
        b.exec('COMMIT');
      } catch (e) { b.exec('ROLLBACK'); throw e; }
      sauverAncrage();
    } else if (!ancrage) {
      // Une chaîne existe mais sa clé a disparu : on ne peut plus rien prouver sur ces lignes. Une nouvelle clé reprend
      // la chaîne à partir de la dernière ligne, et la rupture reste signalée tant que ces lignes sont conservées.
      const fin = derniereLigne(b);
      ancrage = { v: 1, cle: randomBytes(32).toString('hex'), base: GENESE, baseId: 0, reprise: fin.id,
        dernierId: fin.id, derniere: HEX64.test(fin.empreinte ?? '') ? fin.empreinte : GENESE, signale: '' };
      sauverAncrage();
    }
    const fin = derniereLigne(b);
    dernier = fin ? { id: fin.id, empreinte: fin.empreinte ?? GENESE } : depuisBase();
  }

  // Relit toute la chaîne depuis l’ancrage. Aucune écriture : le constat est daté et mis en cache.
  function verifierMaintenant() {
    const { ruptures } = verifierLignes(db.prepare(REQUETE_VERIFICATION).iterate(), ancrage, cle());
    cache = { date: horloge(), version: db.prepare('PRAGMA data_version').get().data_version, ruptures };
    return ruptures;
  }

  // Une rupture nouvelle est consignée une seule fois dans la chaîne elle-même (événement « alteration »).
  function signaler(ruptures) {
    if (!ruptures.length) return;
    const signature = createHash('sha256').update(JSON.stringify(ruptures)).digest('hex').slice(0, 16);
    if (signature === ancrage.signale) return;
    ancrage.signale = signature;
    const date = horloge();
    const entree = decrireRupture(ruptures[0]) + (ruptures.length > 1 ? ` (et ${ruptures.length - 1} autre${ruptures.length > 2 ? 's' : ''})` : '');
    attente.set('alteration:' + signature, { ...contexteVide, date, evenement: 'alteration', compte: '', entree, methode: '', repere: '', nombre: 1 });
    planifier();
  }

  function planifier() {
    if (!minuterie) minuterie = setTimeout(() => { try { ecrire(); } catch { /* Une panne du journal ne bloque pas les connexions. */ } }, 5000).unref();
  }

  function ajouter(b, lignes) {
    if (!lignes.length) return;
    const inserer = b.prepare(`INSERT INTO connexions (${CHAMPS_CHAINE.join(', ')}, precedente, empreinte)
      VALUES (${CHAMPS_CHAINE.map(() => '?').join(', ')}, ?, ?)`);
    b.exec('BEGIN IMMEDIATE');
    let suite = dernier;
    try {
      for (const v of lignes.sort((x, y) => x.date - y.date)) {
        const ligne = { ...v, id: suite.id + 1 };
        const e = empreinte(suite.empreinte, ligne);
        inserer.run(...CHAMPS_CHAINE.map(c => ligne[c] ?? ''), suite.empreinte, e);
        suite = { id: ligne.id, empreinte: e };
      }
      b.exec('COMMIT');
    } catch (e) { b.exec('ROLLBACK'); throw e; }
    dernier = suite;
    lignesEnBase += lignes.length;
    ancrage.dernierId = suite.id; ancrage.derniere = suite.empreinte;
    sauverAncrage();
  }

  // Seule suppression possible : le préfixe des lignes de plus de 7 jours. Le plafond ne supprime jamais rien.
  function purger(b, { forcer = false } = {}) {
    const maintenant = horloge();
    // Au plus une purge par minute (et à chaque entretien) : la lecture filtre déjà les lignes de plus de 7 jours.
    if (!forcer && maintenant - dernierePurge < 60_000) return;
    dernierePurge = maintenant;
    const jeune = b.prepare('SELECT min(id) AS id FROM connexions WHERE date >= ?').get(maintenant - RETENTION_JOURNAL).id;
    const limite = jeune ?? dernier.id + 1;
    const coupe = b.prepare('SELECT id, empreinte FROM connexions WHERE id < ? ORDER BY id DESC LIMIT 1').get(limite);
    if (!coupe) return;
    // Avant de retirer quoi que ce soit, la chaîne est relue (au plus toutes les 10 minutes, et à chaque entretien) :
    // une altération est consignée avant d’être purgée.
    if (!cache || maintenant - cache.date > 600_000 || forcer) signaler(verifierMaintenant());
    const suivante = b.prepare('SELECT min(id) AS id FROM connexions WHERE id >= ?').get(limite).id ?? dernier.id + 1;
    // Ancrage en deux temps : une coupure entre la suppression et la mise à jour ne passe pas pour une altération.
    ancrage.prochaineBase = { id: suivante, empreinte: coupe.empreinte };
    if (!sauverAncrage()) { delete ancrage.prochaineBase; return; }
    lignesEnBase -= Number(b.prepare('DELETE FROM connexions WHERE id < ?').run(limite).changes);
    ancrage.base = coupe.empreinte; ancrage.baseId = coupe.id;
    delete ancrage.prochaineBase;
    if (ancrage.reprise !== undefined && ancrage.reprise <= coupe.id) delete ancrage.reprise;
    if (!derniereLigne(b)) dernier = depuisBase();
    sauverAncrage();
    // Retirer un préfixe ne change pas le constat des lignes restantes : le cache reste valable.
    if (cache) cache = { ...cache, ruptures: cache.ruptures.filter(r => r.id >= limite) };
  }

  // Plafond atteint : le journal le signale (une fois par heure) et ne détaille plus les visites ni les échecs.
  function sature(date) {
    if (lignesEnBase + attente.size < maximum) return false;
    if (date - derniereSaturation > HEURE) {
      derniereSaturation = date;
      attente.set('saturation:' + date, { ...contexteVide, date, evenement: 'saturation', compte: '',
        entree: 'Journal saturé : visites et échecs regroupés par heure', methode: '', repere: '', nombre: 1 });
    }
    return true;
  }

  function ecrire({ toutRegrouper = false, purge = false } = {}) {
    clearTimeout(minuterie); minuterie = null;
    const b = base();
    // La base doit finir là où le serveur l’a laissée : sinon des lignes ont été retirées à chaud.
    const fin = derniereLigne(b);
    if (fin ? fin.id !== dernier.id || !egal(fin.empreinte, dernier.empreinte) : dernier.id !== ancrage.baseId) {
      signaler(verifierMaintenant());
      dernier = fin && HEX64.test(fin.empreinte ?? '') ? { id: fin.id, empreinte: fin.empreinte } : depuisBase();
    }
    const maintenant = horloge();
    // Les lignes ne quittent la file qu’une fois écrites : un échec (base verrouillée) les laisse pour le lot suivant.
    vider(b, maintenant, toutRegrouper);
    purger(b, { forcer: purge });
    // Les constats consignés pendant la purge (altération) sont écrits tout de suite.
    if (attente.size) vider(b, maintenant, false);
  }
  function vider(b, maintenant, toutRegrouper) {
    const cles = [...attente.keys()];
    const lignes = cles.map(cle => attente.get(cle));
    const echues = [...regroupes].filter(([, v]) => toutRegrouper || v.fin <= maintenant);
    for (const [, { fin: _, ...ligne }] of echues) lignes.push(ligne);
    ajouter(b, lignes);
    for (const cle of cles) attente.delete(cle);
    for (const [cle] of echues) regroupes.delete(cle);
  }

  function integrite() {
    const maintenant = horloge();
    if (!cache || maintenant - cache.date > 60_000 || db.prepare('PRAGMA data_version').get().data_version !== cache.version) {
      signaler(verifierMaintenant());
      if (attente.size) ecrire();
    }
    const alteration = db.prepare("SELECT date, entree FROM connexions WHERE evenement = 'alteration' AND date >= ? ORDER BY id DESC LIMIT 1")
      .get(maintenant - RETENTION_JOURNAL);
    const saturation = db.prepare("SELECT date, entree FROM connexions WHERE evenement = 'saturation' AND date >= ? ORDER BY id DESC LIMIT 1")
      .get(maintenant - JOUR);
    return {
      etat: cache.ruptures.length || alteration ? 'altere' : 'intact',
      ruptures: cache.ruptures.slice(0, 10).map(r => ({ ...r, texte: decrireRupture(r) })), verifieeLe: cache.date,
      ...(alteration && { derniereAlteration: { ...alteration } }),
      ...(saturation && { saturation: { ...saturation } }),
    };
  }

  function bilan(maintenant) {
    const compteurs = db.prepare(`SELECT
      coalesce(sum(nombre) FILTER (WHERE evenement = 'connexion'), 0) AS connexions,
      coalesce(sum(nombre) FILTER (WHERE evenement = 'refus'), 0) AS refus,
      coalesce(sum(nombre) FILTER (WHERE evenement = 'blocage'), 0) AS limitations,
      count(DISTINCT nullif(ip, '')) FILTER (WHERE evenement = 'blocage') AS adressesLimitees
      FROM connexions WHERE date >= ?`);
    const derniere = db.prepare("SELECT max(date) AS date FROM connexions WHERE evenement = 'connexion' AND date >= ?")
      .get(maintenant - RETENTION_JOURNAL);
    return {
      heures24: { ...compteurs.get(maintenant - JOUR) },
      jours7: { ...compteurs.get(maintenant - 7 * JOUR) },
      derniereConnexion: derniere.date,
    };
  }
  function entretenir() {
    if (!db && !existsSync(fichier)) return;
    try {
      ecrire({ purge: true });
      // Contrôle complet au moins une fois par heure (l’ouverture vient de le faire).
      if (!cache || horloge() - cache.date > 60_000) signaler(verifierMaintenant());
      if (attente.size) ecrire();
    } catch { /* Une panne du journal ne bloque pas le portail. */ }
  }
  entretenir();
  const entretien = setInterval(entretenir, intervallePurge).unref();
  return {
    noter(type, contexte, compte = '', entree = '', methode = '', repere = '') {
      if (!EVENEMENTS.includes(type)) return;
      const date = horloge();
      methode = METHODES.includes(methode) ? methode : '';
      repere = /^[0-9a-f]{16}$/.test(repere) ? repere : '';
      const heure = Math.floor(date / HEURE);
      if (heure !== budget.heure) budget = { heure, visites: 0, echecs: 0, effacements: 0, reglages: 0 };
      const famille = FAMILLES[type];
      const cle = JSON.stringify([type, contexte, compte, entree, methode, repere, Math.floor(date / 5000)]);
      const precedent = attente.get(cle);
      if (precedent) { precedent.nombre++; precedent.date = date; }
      else if (famille && (budget[famille] >= (budgets[famille] ?? 0) || sature(date))) {
        // Budget de l’heure épuisé (ou plafond atteint) : un même type ne crée plus qu’une ligne par tranche de
        // 5 minutes (par heure au plafond), avec le contexte du premier. Une rafale ne chasse donc aucune trace.
        const tranche = sature(date) ? 'h' + heure : Math.floor(date / TRANCHE_REGROUPEMENT);
        const regroupe = regroupes.get(type + ':' + tranche);
        if (regroupe) { regroupe.nombre++; regroupe.date = date; }
        else regroupes.set(type + ':' + tranche, { ...contexte, date, evenement: type, compte, entree, methode, repere, nombre: 1,
          fin: typeof tranche === 'string' ? (heure + 1) * HEURE : (tranche + 1) * TRANCHE_REGROUPEMENT });
      } else {
        // File pleine : écrire le lot. Si la base refuse, la file grandit (bornée) ; seule une visite peut être
        // abandonnée au-delà de 8 192 entrées, jamais une connexion ni un échec.
        if (attente.size >= 512) {
          try { ecrire(); } catch { if (attente.size >= 8192 && type === 'visite') return; }
        }
        if (famille) budget[famille]++;
        attente.set(cle, { ...contexte, date, evenement: type, compte, entree, methode, repere, nombre: 1 });
      }
      planifier();
    },
    lire({ jours = 7, type = '', recherche = '', avant = 0, limite = 50 } = {}) {
      ecrire({ toutRegrouper: true });
      const maintenant = horloge();
      const periode = Math.min(Number(jours) || 7, 7);
      const args = [maintenant - periode * JOUR, type, type];
      let filtre = "date >= ? AND (? = '' OR evenement = ?)";
      if (recherche) {
        filtre += " AND instr(cle_recherche(ip || ' ' || appareil || ' ' || navigateur || ' ' || systeme || ' ' || ville || ' ' || region || ' ' || pays || ' ' || compte || ' ' || entree), ?) > 0";
        args.push(cleRecherche(recherche));
      }
      const totaux = db.prepare('SELECT evenement, sum(nombre) AS n FROM connexions WHERE '+filtre+' GROUP BY evenement').all(...args);
      const lignes = db.prepare(`SELECT ${SELECTION} FROM connexions WHERE `+filtre+' AND (? = 0 OR id < ?) ORDER BY id DESC LIMIT ?')
        .all(...args,avant,avant,limite+1);
      return { lignes:lignes.slice(0,limite).map(l => ({ ...l })), suite:lignes.length > limite, totaux:Object.fromEntries(totaux.map(v=>[v.evenement,v.n])),
        bilan:bilan(maintenant), integrite: integrite(), duree:7, maximum };
    },
    // Constat complet et immédiat de la chaîne (démarrage, outil, tests). Ne modifie aucune ligne existante.
    verifier() {
      base();
      const ruptures = verifierMaintenant();
      signaler(ruptures);
      return { ...integrite(), ruptures: ruptures.map(r => ({ ...r })) };
    },
    // Repère d’un appareil : HMAC tronqué de son cookie aléatoire. Le cookie lui-même n’est jamais conservé.
    empreinteAppareil(id) {
      if (typeof id !== 'string' || !HEX64.test(id)) return '';
      base();
      return createHmac('sha256', cle()).update('appareil:' + id).digest('hex').slice(0, 16);
    },
    nouveautes(repere, { limite = 20 } = {}) {
      ecrire({ toutRegrouper: true });
      const maintenant = horloge();
      const cle = /^[0-9a-f]{16}$/.test(repere ?? '') ? repere : '';
      const vu = cle ? db.prepare('SELECT dernier_id, date FROM reperes WHERE cle = ?').get(cle) : undefined;
      const notables = EVENEMENTS_NOTABLES.map(() => '?').join(', ');
      const filtre = `evenement IN (${notables}) AND id > ? AND date >= ? AND (? = '' OR repere != ?)`;
      const args = [...EVENEMENTS_NOTABLES, vu?.dernier_id ?? 0, maintenant - RETENTION_JOURNAL, cle, cle];
      const lignes = db.prepare(`SELECT ${SELECTION} FROM connexions WHERE ${filtre} ORDER BY id DESC LIMIT ?`).all(...args, limite);
      const totaux = db.prepare(`SELECT evenement, sum(nombre) AS n FROM connexions WHERE ${filtre} GROUP BY evenement`).all(...args);
      return {
        appareilConnu: Boolean(vu), depuis: vu ? vu.date : maintenant - RETENTION_JOURNAL,
        lignes: lignes.map(l => ({ ...l })), totaux: Object.fromEntries(totaux.map(v => [v.evenement, v.n])),
        dernierId: derniereLigne(db)?.id ?? 0, integrite: integrite(),
      };
    },
    // Appareil vu depuis moins de 30 jours ? Mémorise ce passage et renvoie true si l’appareil est nouveau.
    // Seule l’empreinte du repère est gardée, 256 appareils au plus (les plus anciens sortent en premier).
    memoriserAppareil(repere) {
      if (!/^[0-9a-f]{16}$/.test(repere ?? '')) return true;
      base();
      const maintenant = horloge();
      db.prepare('DELETE FROM appareils WHERE vu < ?').run(maintenant - JOURS_APPAREIL_CONNU * JOUR);
      const connu = db.prepare('SELECT vu FROM appareils WHERE cle = ?').get(repere);
      db.prepare('INSERT INTO appareils (cle, vu) VALUES (?, ?) ON CONFLICT(cle) DO UPDATE SET vu = excluded.vu').run(repere, maintenant);
      db.prepare('DELETE FROM appareils WHERE cle NOT IN (SELECT cle FROM appareils ORDER BY vu DESC LIMIT ?)').run(MAX_APPAREILS);
      return !connu;
    },
    // N’avance que le repère de l’appareil qui le demande, jamais au-delà de la dernière ligne réelle.
    marquerVu(repere, id) {
      if (!/^[0-9a-f]{16}$/.test(repere ?? '') || !Number.isSafeInteger(id) || id < 0) return false;
      ecrire({ toutRegrouper: true });
      const borne = Math.min(id, derniereLigne(db)?.id ?? 0);
      db.prepare(`INSERT INTO reperes (cle, dernier_id, date) VALUES (?, ?, ?)
        ON CONFLICT(cle) DO UPDATE SET dernier_id = max(dernier_id, excluded.dernier_id), date = excluded.date`).run(repere, borne, horloge());
      db.prepare('DELETE FROM reperes WHERE cle NOT IN (SELECT cle FROM reperes ORDER BY date DESC LIMIT ?)').run(MAX_REPERES);
      return true;
    },
    fermer() {
      clearInterval(entretien);
      try { if (attente.size || regroupes.size) ecrire({ toutRegrouper: true }); }
      catch { /* Le support peut être indisponible à l’arrêt. */ }
      finally { clearTimeout(minuterie); minuterie = null; db?.close(); db = null; cache = null; }
    },
  };
}
