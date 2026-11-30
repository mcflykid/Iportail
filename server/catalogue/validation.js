import { isIP } from 'node:net';
import { SERVICES_RETIRES } from './services-retires.js';

export const NOM_ICONE_BOUTIQUE = /^[a-f0-9]{32}\.(png|jpg|webp)$/;

const ID = /^[a-z][a-z0-9-]{1,39}$/;
const FORMATS = new Set(['nombre', 'pourcentage', 'octets', 'octets-par-seconde', 'octets/s', 'duree', 'texte', 'etat']);
const TAILLES = new Set(['petit', 'moyen', 'grand', 'enorme']);
const TYPES_CONNEXION = new Set(['aucune', 'entete-cle', 'bearer', 'basic', 'session-identifiants', 'session-entete']);
const MAX_TEXTE = 160;
const erreur = (detail) => { throw new Error(`Définition invalide : ${detail}`); };

function objet(v) { return v !== null && typeof v === 'object' && !Array.isArray(v); }
function texte(v, max = MAX_TEXTE) { return typeof v === 'string' && v.trim().length > 0 && v.length <= max && !/[\u0000-\u001f\u007f]/.test(v); }
function cheminJson(v) { return typeof v === 'string' && v.length <= 200 && /^(?:[A-Za-z_$][\w$]*)(?:\.[A-Za-z_$][\w$]*)*$/.test(v) && !/(?:^|\.)(?:__proto__|prototype|constructor)(?:\.|$)/.test(v); }
function cheminCalcul(v) { return v === '@' || cheminJson(v); }
const ENTETE_AUTH = /^(?:authorization|x-[a-z0-9-]*(?:api[-_]?key|apikey|token|auth|sid|session|secret))$/i;
const ENTETE_INTERDITE = /^(?:host|forwarded|origin|referer|cookie|set-cookie|content-type|content-length|accept|user-agent|connection|keep-alive|transfer-encoding|upgrade|proxy-.*|x-(?:forwarded|host|origin|referer|cookie|real-ip|proxy|original-url|rewrite-url|http-method-override)(?:-|$).*)$/i;
export function enteteAuthValide(nom) { return typeof nom === 'string' && ENTETE_AUTH.test(nom) && !ENTETE_INTERDITE.test(nom); }
function requeteSansSecret(chemin) {
  const query = chemin.split('?')[1];
  if (!query) return true;
  for (const cle of new URLSearchParams(query).keys()) if (/(?:api.?key|token|password|passwd|secret|auth|sid|session|credential)/i.test(cle)) return false;
  return true;
}

export function adresseValide(adresse) {
  if (typeof adresse !== 'string' || adresse.length > 200) return false;
  let url;
  try { url = new URL(adresse); } catch { return false; }
  if (!['http:', 'https:'].includes(url.protocol) || url.username || url.password || url.search || url.hash || !url.hostname) return false;
  return !adresseHoteInterdit(url.hostname);
}

function ipv4Interdite(ip) {
  const p = ip.split('.').map(Number);
  return p.length !== 4 || p[0] === 0 || p[0] === 169 && p[1] === 254 || p[0] >= 224;
}
function adresseHoteInterdit(hostname) {
  const hote = hostname.toLowerCase().replace(/^\[|\]$/g, '').replace(/\.$/, '');
  if (hote === 'metadata' || hote.startsWith('metadata.') || hote === 'instance-data' || hote.startsWith('instance-data.')) return true;
  const famille = isIP(hote);
  if (famille === 4) return ipv4Interdite(hote);
  if (famille === 6) {
    const ip = hote.toLowerCase();
    if (ip === '::' || ip.startsWith('ff')) return true;
    if (/^(?:fe[89ab][0-9a-f]:)/i.test(ip)) return true; // fe80::/10
    const m = ip.match(/^::ffff:(?:(\d+\.\d+\.\d+\.\d+)|([0-9a-f]{1,4}):([0-9a-f]{1,4}))$/);
    if (m) {
      const v4 = m[1] ?? [Number.parseInt(m[2], 16) >> 8, Number.parseInt(m[2], 16) & 255, Number.parseInt(m[3], 16) >> 8, Number.parseInt(m[3], 16) & 255].join('.');
      if (ipv4Interdite(v4)) return true;
    }
    if (ip === 'fd00:ec2::254') return true; // endpoint IPv6 des métadonnées AWS
  }
  return false;
}

export function validerDefinition(def) {
  if (!objet(def)) erreur('objet attendu');
  if (SERVICES_RETIRES.has(def.id)) erreur('service retiré du catalogue');
  const cles = ['id', 'nom', 'categorie', 'icone', 'description', 'adresseParDefaut', 'port', 'acces', 'connexion', 'requetes', 'champs', 'tailles', 'liste', 'exemple'];
  if (Object.keys(def).some((k) => !cles.includes(k))) erreur('propriété inconnue');
  if (!ID.test(def.id ?? '') || !texte(def.nom) || !texte(def.categorie, 48) || !texte(def.icone, 80) || !texte(def.description, 240)) erreur('identité ou description');
  if (def.adresseParDefaut !== undefined && def.adresseParDefaut !== '' && !adresseValide(def.adresseParDefaut)) erreur('adresse par défaut');
  if (def.port !== undefined && (!Number.isInteger(def.port) || def.port < 1 || def.port > 65535)) erreur('port');
  if (!Array.isArray(def.acces) || def.acces.length > 10) erreur('accès');
  const acces = new Set();
  for (const champ of def.acces) {
    if (!objet(champ) || Object.keys(champ).some((k) => !['id', 'libelle', 'secret', 'aide'].includes(k)) || !ID.test(champ.id ?? '') || champ.id === 'url' || !texte(champ.libelle) || typeof champ.secret !== 'boolean' || !texte(champ.aide, 240) || acces.has(champ.id)) erreur('champ d’accès');
    acces.add(champ.id);
  }
  if (!objet(def.connexion) || Object.keys(def.connexion).some((k) => !['type', 'champ', 'entete', 'champUtilisateur', 'champMotDePasse', 'nomChampUtilisateur', 'nomChampMotDePasse', 'cheminConnexion', 'cookie', 'cheminJeton', 'certificatLocal', 'bearer'].includes(k)) || !TYPES_CONNEXION.has(def.connexion.type)) erreur('connexion non prise en charge');
  if (def.connexion.certificatLocal !== undefined && def.connexion.certificatLocal !== true) erreur('option certificat local');
  const connexionCles = {
    aucune: ['type'], 'entete-cle': ['type', 'champ', 'entete'], bearer: ['type', 'champ'],
    basic: ['type', 'champUtilisateur', 'champMotDePasse'],
    'session-identifiants': ['type', 'champUtilisateur', 'champMotDePasse', 'nomChampUtilisateur', 'nomChampMotDePasse', 'cheminConnexion', 'cookie'],
    'session-entete': ['type', 'champUtilisateur', 'nomChampUtilisateur', 'bearer', 'champMotDePasse', 'nomChampMotDePasse', 'cheminConnexion', 'cheminJeton', 'entete'],
  }[def.connexion.type];
  if (Object.keys(def.connexion).some((k) => k !== 'certificatLocal' && !connexionCles.includes(k))) erreur('options de connexion');
  if (def.connexion.type === 'aucune' && (def.connexion.champ !== undefined || def.connexion.entete !== undefined)) erreur('connexion sans authentification');
  if (def.connexion.type === 'entete-cle' || def.connexion.type === 'bearer') {
    if (!acces.has(def.connexion.champ) || !def.acces.find((a) => a.id === def.connexion.champ)?.secret) erreur('champ secret de connexion');
    if (def.connexion.type === 'entete-cle' && !enteteAuthValide(def.connexion.entete)) erreur('nom d’en-tête d’authentification');
    if (def.connexion.type === 'bearer' && def.connexion.entete !== undefined) erreur('en-tête Bearer fixe');
  }
  if (def.connexion.type === 'basic' || def.connexion.type === 'session-identifiants') {
    const user = def.acces.find((a) => a.id === def.connexion.champUtilisateur);
    const pass = def.acces.find((a) => a.id === def.connexion.champMotDePasse);
    if (!user || !pass || !pass.secret || user.id === pass.id) erreur('identifiants de connexion');
    if (def.connexion.type === 'basic' && Object.keys(def.connexion).some((k) => !['type', 'champUtilisateur', 'champMotDePasse'].includes(k))) erreur('connexion Basic');
    if (def.connexion.type === 'session-identifiants') {
      if (!texte(def.connexion.cheminConnexion, 200) || !def.connexion.cheminConnexion.startsWith('/') || def.connexion.cheminConnexion.startsWith('//') || /[?#\\\u0000-\u001f]/.test(def.connexion.cheminConnexion) || def.connexion.cheminConnexion.split('/').some((x) => x === '.' || x === '..') || !/^[A-Za-z0-9_-]{1,64}$/.test(def.connexion.cookie ?? '') || !/^[A-Za-z][A-Za-z0-9_-]{0,63}$/.test(def.connexion.nomChampUtilisateur ?? '') || !/^[A-Za-z][A-Za-z0-9_-]{0,63}$/.test(def.connexion.nomChampMotDePasse ?? '') || def.connexion.certificatLocal !== undefined && def.connexion.certificatLocal !== true) erreur('session déclarée');
    }
  }
  if (def.connexion.type === 'session-entete') {
    const { champUtilisateur, nomChampUtilisateur, bearer, entete } = def.connexion;
    if ((champUtilisateur !== undefined || nomChampUtilisateur !== undefined) &&
        (!acces.has(champUtilisateur) || champUtilisateur === def.connexion.champMotDePasse ||
         !/^[A-Za-z][A-Za-z0-9_-]{0,63}$/.test(nomChampUtilisateur ?? '') ||
         nomChampUtilisateur === def.connexion.nomChampMotDePasse)) erreur('identifiant de session');
    if (bearer !== undefined && (bearer !== true || entete?.toLowerCase() !== 'authorization')) erreur('jeton Bearer de session');
    const pass = def.acces.find((a) => a.id === def.connexion.champMotDePasse);
    if (!pass?.secret || !/^[A-Za-z][A-Za-z0-9_-]{0,63}$/.test(def.connexion.nomChampMotDePasse ?? '') ||
        !texte(def.connexion.cheminConnexion, 200) || !def.connexion.cheminConnexion.startsWith('/') || def.connexion.cheminConnexion.startsWith('//') || /[?#\\\u0000-\u001f]/.test(def.connexion.cheminConnexion) || def.connexion.cheminConnexion.split('/').some((x) => x === '.' || x === '..') ||
        !cheminJson(def.connexion.cheminJeton) || !enteteAuthValide(def.connexion.entete)) erreur('session à en-tête');
  }
  if (!Array.isArray(def.requetes) || !def.requetes.length || def.requetes.length > 20) erreur('requêtes');
  const requetes = new Set();
  for (const req of def.requetes) {
    if (!objet(req) || Object.keys(req).some((k) => !['id', 'chemin', 'ocs'].includes(k)) || !ID.test(req.id ?? '') || requetes.has(req.id)) erreur('requête GET');
    if (typeof req.chemin !== 'string' || req.chemin.length > 200 || !req.chemin.startsWith('/') || req.chemin.startsWith('//') || /[#\\\u0000-\u001f]/.test(req.chemin) || /%(?:2e|2f|5c)/i.test(req.chemin.split('?', 1)[0]) || req.chemin.split(/[/?]/).some((part) => part === '.' || part === '..') || !requeteSansSecret(req.chemin)) erreur('chemin GET sans secret');
    if (req.ocs !== undefined && req.ocs !== true) erreur('en-tête OCS');
    for (const segment of req.chemin.split('?', 1)[0].split('/')) {
      if (!/[{}]/.test(segment)) continue;
      const nom = /^\{([a-z][a-z0-9-]{1,39})\}$/.exec(segment)?.[1];
      if (!def.acces.some((c) => c.id === nom && c.secret === false)) erreur('segment GET');
    }
    if (/[{}]/.test(req.chemin.split('?')[1] ?? '')) erreur('paramètre GET fixe');
    requetes.add(req.id);
  }
  if (!Array.isArray(def.champs) || !def.champs.length || def.champs.length > 24) erreur('champs');
  for (const champ of def.champs) {
    if (!objet(champ) || Object.keys(champ).some((k) => !['libelle', 'requete', 'chemin', 'cheminSecours', 'format', 'unite', 'calcul'].includes(k)) || !texte(champ.libelle) || !requetes.has(champ.requete) || !FORMATS.has(champ.format)) erreur('champ de mesure');
    if (champ.chemin !== undefined && !cheminJson(champ.chemin)) erreur('chemin JSON');
    if (champ.cheminSecours !== undefined && (!champ.chemin || champ.calcul || !cheminJson(champ.cheminSecours))) erreur('champ de repli');
    if (champ.unite !== undefined && !texte(champ.unite, 24)) erreur('unité');
    if (champ.calcul !== undefined) {
      if (!objet(champ.calcul) || Object.keys(champ.calcul).some((k) => !['type', 'chemin', 'conditions', 'propriete'].includes(k)) || !['somme', 'compte', 'longueur', 'compte-si', 'indicateur'].includes(champ.calcul.type) || (champ.calcul.chemin !== undefined && !cheminCalcul(champ.calcul.chemin)) || (!champ.calcul.chemin && !champ.chemin)) erreur('calcul');
      if (champ.calcul.propriete !== undefined && (champ.calcul.type !== 'somme' || !cheminJson(champ.calcul.propriete))) erreur('propriété de somme');
      if (champ.calcul.type === 'compte-si' && (!Array.isArray(champ.calcul.conditions) || !champ.calcul.conditions.length || champ.calcul.conditions.length > 8 || champ.calcul.conditions.some((c) => !objet(c) || Object.keys(c).some((k) => !['chemin', 'egal'].includes(k)) || !cheminJson(c.chemin) || !['string', 'number', 'boolean'].includes(typeof c.egal)))) erreur('conditions de calcul');
      if (champ.calcul.type !== 'compte-si' && champ.calcul.conditions !== undefined) erreur('conditions non prises en charge');
    } else if (!champ.chemin) erreur('chemin manquant');
  }
  if (def.liste !== undefined) {
    const liste = def.liste;
    if (!objet(liste) || Object.keys(liste).some((k) => !['requete', 'chemin', 'limite', 'champs'].includes(k)) || !requetes.has(liste.requete) || !cheminJson(liste.chemin) ||
        (liste.limite !== undefined && (!Number.isInteger(liste.limite) || liste.limite < 1 || liste.limite > 30)) || !Array.isArray(liste.champs) || liste.champs.length < 1 || liste.champs.length > 4) erreur('liste');
    for (const champ of liste.champs) {
      if (!objet(champ) || Object.keys(champ).some((k) => !['libelle', 'chemin', 'format', 'unite'].includes(k)) || !texte(champ.libelle) || !cheminJson(champ.chemin) || !FORMATS.has(champ.format) || champ.unite !== undefined && !texte(champ.unite, 24)) erreur('champ de liste');
    }
  }
  if (def.exemple !== undefined && (!Array.isArray(def.exemple) ||
      def.exemple.length !== def.champs.length || def.exemple.some((valeur, index) =>
        typeof valeur !== 'number' || !Number.isFinite(valeur) || valeur < 0 ||
        ['texte', 'etat'].includes(def.champs[index].format) ||
        def.champs[index].format === 'pourcentage' && valeur > 100))) erreur('exemple');
  if (!Array.isArray(def.tailles) || !def.tailles.length || def.tailles.some((t) => !TAILLES.has(t)) || new Set(def.tailles).size !== def.tailles.length) erreur('tailles');
  return structuredClone(def);
}

export function validerAdresse(adresse) { return adresseValide(adresse); }
