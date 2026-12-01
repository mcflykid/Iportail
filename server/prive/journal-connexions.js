// Journal privé des ouvertures du portail et des connexions. Seuls des champs identifiés sont conservés.
import { DatabaseSync } from 'node:sqlite';
import { openSync, closeSync, existsSync, fchmodSync } from 'node:fs';
import { isIP } from 'node:net';
import { isUtf8 } from 'node:buffer';
import { ipClient, adresseDuTunnel } from '../securite.js';

const JOUR = 86_400_000;
const EVENEMENTS = ['visite', 'connexion', 'refus', 'blocage', 'deconnexion'];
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

export function creerJournalConnexions(fichier, { horloge = Date.now, intervallePurge = 3_600_000 } = {}) {
  let db, minuterie;
  const attente = new Map();
  function base() {
    if (db) return db;
    // Le mode de openSync ne change pas les droits d'un ancien fichier : les IP et détails restent privés après restauration.
    const descripteur = openSync(fichier, 'a', 0o600);
    try { fchmodSync(descripteur, 0o600); } finally { closeSync(descripteur); }
    const nouvelle = new DatabaseSync(fichier);
    try {
      // lower() de SQLite ignore les majuscules accentuées dans les noms de villes et de régions.
      nouvelle.function('cle_recherche', { deterministic: true }, cleRecherche);
      nouvelle.exec(`CREATE TABLE IF NOT EXISTS connexions (
        id INTEGER PRIMARY KEY, date INTEGER NOT NULL, evenement TEXT NOT NULL, ip TEXT NOT NULL,
        appareil TEXT NOT NULL, navigateur TEXT NOT NULL, systeme TEXT NOT NULL, origine TEXT NOT NULL,
        pays TEXT NOT NULL, ville TEXT NOT NULL, region TEXT NOT NULL, compte TEXT NOT NULL, entree TEXT NOT NULL, nombre INTEGER NOT NULL) STRICT`);
      // Les anciennes lignes restent lisibles. Leur méthode ne peut pas être déduite du réglage actuel.
      nouvelle.exec('BEGIN IMMEDIATE');
      if (!nouvelle.prepare('PRAGMA table_info(connexions)').all().some(colonne => colonne.name === 'methode'))
        nouvelle.exec("ALTER TABLE connexions ADD COLUMN methode TEXT NOT NULL DEFAULT ''");
      nouvelle.exec('COMMIT');
    } catch (e) { nouvelle.close(); throw e; }
    db = nouvelle;
    return db;
  }
  function ecrire() {
    clearTimeout(minuterie); minuterie = null;
    const b = base();
    b.exec('BEGIN');
    try {
      const ajouter = b.prepare(`INSERT INTO connexions
        (date, evenement, ip, appareil, navigateur, systeme, origine, pays, ville, region, compte, entree, nombre, methode)
        VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?)`);
      for (const v of [...attente.values()].sort((a,b)=>a.date-b.date))
        ajouter.run(v.date,v.evenement,v.ip,v.appareil,v.navigateur,v.systeme,v.origine,v.pays,v.ville,v.region,v.compte,v.entree,v.nombre,v.methode);
      b.prepare('DELETE FROM connexions WHERE date < ?').run(horloge()-30*JOUR);
      b.exec('DELETE FROM connexions WHERE id <= (SELECT id FROM connexions ORDER BY id DESC LIMIT 1 OFFSET 5000)');
      b.exec('COMMIT'); attente.clear();
    } catch (e) { b.exec('ROLLBACK'); throw e; }
  }
  function bilan(maintenant) {
    const compteurs = db.prepare(`SELECT
      coalesce(sum(nombre) FILTER (WHERE evenement = 'connexion'), 0) AS connexions,
      coalesce(sum(nombre) FILTER (WHERE evenement = 'refus'), 0) AS refus,
      coalesce(sum(nombre) FILTER (WHERE evenement = 'blocage'), 0) AS limitations,
      count(DISTINCT nullif(ip, '')) FILTER (WHERE evenement = 'blocage') AS adressesLimitees
      FROM connexions WHERE date >= ?`);
    const derniere = db.prepare("SELECT max(date) AS date FROM connexions WHERE evenement = 'connexion'").get();
    return {
      heures24: { ...compteurs.get(maintenant - JOUR) },
      jours7: { ...compteurs.get(maintenant - 7 * JOUR) },
      derniereConnexion: derniere.date,
    };
  }
  function entretenir() {
    if (!db && !existsSync(fichier)) return;
    try { ecrire(); } catch { /* Une panne du journal ne bloque pas le portail. */ }
  }
  entretenir();
  const entretien = setInterval(entretenir, intervallePurge).unref();
  return {
    noter(type, contexte, compte = '', entree = '', methode = '') {
      if (!EVENEMENTS.includes(type)) return;
      const date = horloge();
      methode = METHODES.includes(methode) ? methode : '';
      const cle = JSON.stringify([type, contexte, compte, entree, methode, Math.floor(date/5000)]);
      const precedent = attente.get(cle);
      if (precedent) { precedent.nombre++; precedent.date = date; }
      else {
        // Grouper les rafales sans abandonner une nouvelle visite quand la file est pleine.
        if (attente.size >= 512) { try { ecrire(); } catch { return; } }
        attente.set(cle,{...contexte,date,evenement:type,compte,entree,methode,nombre:1});
      }
      if (!minuterie) minuterie = setTimeout(() => { try { ecrire(); } catch { /* Une panne du journal ne bloque pas les connexions. */ } },5000).unref();
    },
    lire({ jours = 7, type = '', recherche = '', avant = 0, limite = 50 } = {}) {
      ecrire();
      const maintenant = horloge();
      const args = [maintenant - jours * JOUR, type, type];
      let filtre = "date >= ? AND (? = '' OR evenement = ?)";
      if (recherche) {
        filtre += " AND instr(cle_recherche(ip || ' ' || appareil || ' ' || navigateur || ' ' || systeme || ' ' || ville || ' ' || region || ' ' || pays || ' ' || compte || ' ' || entree), ?) > 0";
        args.push(cleRecherche(recherche));
      }
      const totaux = db.prepare('SELECT evenement, sum(nombre) AS n FROM connexions WHERE '+filtre+' GROUP BY evenement').all(...args);
      const lignes = db.prepare('SELECT * FROM connexions WHERE '+filtre+' AND (? = 0 OR id < ?) ORDER BY id DESC LIMIT ?')
        .all(...args,avant,avant,limite+1);
      return { lignes:lignes.slice(0,limite), suite:lignes.length > limite, totaux:Object.fromEntries(totaux.map(v=>[v.evenement,v.n])),
        bilan:bilan(maintenant), duree:30, maximum:5000 };
    },
    fermer() {
      clearInterval(entretien);
      try { if (attente.size) ecrire(); }
      catch { /* Le support peut être indisponible à l’arrêt. */ }
      finally { clearTimeout(minuterie); db?.close(); db = null; }
    },
  };
}
