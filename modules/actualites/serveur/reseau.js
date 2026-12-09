import { reunirSignaux } from '../../../server/sources/annulation.js';
import { lookup } from 'node:dns/promises';
import { request as http } from 'node:http';
import { request as https } from 'node:https';
import { BlockList, isIP } from 'node:net';
import { TAILLE_XML } from './xml.js';

const interdites = new BlockList();
const globalesV6 = new BlockList();
globalesV6.addSubnet('2000::', 3, 'ipv6');
// Plages IPv4 à usage spécial et préfixes IPv6 spéciaux dans l'espace unicast mondial.
for (const [adresse, taille] of [
  ['0.0.0.0', 8], ['10.0.0.0', 8], ['100.64.0.0', 10], ['127.0.0.0', 8],
  ['169.254.0.0', 16], ['172.16.0.0', 12], ['192.0.0.0', 24], ['192.0.2.0', 24],
  ['192.88.99.0', 24], ['192.168.0.0', 16], ['198.18.0.0', 15], ['198.51.100.0', 24],
  ['203.0.113.0', 24], ['224.0.0.0', 3], ['168.63.129.16', 32],
]) interdites.addSubnet(adresse, taille);
for (const [adresse, taille] of [['2001::', 23], ['2001:db8::', 32], ['2002::', 16], ['3fff::', 20]])
  interdites.addSubnet(adresse, taille, 'ipv6');

function publique(adresse, famille) {
  if (isIP(adresse) !== famille) return false;
  return famille === 4 ? !interdites.check(adresse) :
    globalesV6.check(adresse, 'ipv6') && !interdites.check(adresse, 'ipv6');
}

export function urlPublique(brut, base) {
  if (typeof brut !== 'string' || !brut.trim() || brut.length > 2048 || /[\x00-\x1f\x7f]/.test(brut)) return null;
  try {
    const url = new URL(brut, base);
    if (!['http:', 'https:'].includes(url.protocol) || url.username || url.password || url.href.length > 2048) return null;
    const hote = url.hostname.replace(/^\[|\]$/g, '').replace(/\.$/, '');
    const famille = isIP(hote);
    if (famille ? !publique(hote, famille) :
      !hote.includes('.') || /\.(?:localhost|local|lan|internal|home\.arpa|onion)$/i.test(hote)) return null;
    url.hash = '';
    return url;
  } catch { return null; }
}

function avecDelai(promesse, signal) {
  return new Promise((resolve, reject) => {
    const annuler = () => reject(signal.reason);
    signal.addEventListener('abort', annuler, { once: true });
    promesse.then(resolve, reject).finally(() => signal.removeEventListener('abort', annuler));
    if (signal.aborted) annuler();
  });
}

// Décodage des octets d'un flux. Ordre de priorité : marque d'ordre des octets, charset de l'en-tête Content-Type,
// déclaration du prologue XML, <meta charset> d'une page HTML, puis UTF-8. Seul UTF-8 est strict : un octet invalide
// refuse le flux. Les jeux hérités (ISO-8859-1, Windows-1252…) remplacent leurs octets inconnus par « � ».
export function decoderTexte(octets, contentType = '') {
  if (octets.subarray(0, 3).equals(Buffer.from('efbbbf', 'hex'))) return new TextDecoder('utf-8', { fatal: true }).decode(octets);
  const debut = octets.toString('latin1', 0, 1024);
  const declare = /;\s*charset\s*=\s*"?([\w.:-]{1,40})/i.exec(contentType)?.[1]
    ?? /^\s*<\?xml[^>]*\bencoding\s*=\s*["']([\w.:-]{1,40})["']/i.exec(debut)?.[1]
    ?? /<meta\b[^>]*\bcharset\s*=\s*["']?([\w.:-]{1,40})/i.exec(debut)?.[1] ?? 'utf-8';
  let decodeur;
  try { decodeur = new TextDecoder(declare, { fatal: /^utf-?8$/i.test(declare) }); }
  catch { throw new Error('Encodage de flux non pris en charge.'); }
  return decodeur.decode(octets);
}

const TYPES = new Set(['application/rss+xml', 'application/atom+xml', 'application/xml', 'text/xml',
  'application/rdf+xml', 'application/x-rss+xml']);

const TYPES_HTML = ['text/html', 'application/xhtml+xml'];

async function adressesPubliques(url, resoudre, signal) {
  const hote = url.hostname.replace(/^\[|\]$/g, '');
  const famille = isIP(hote);
  const adresses = famille ? [{ address: hote, family: famille }] :
    await avecDelai(resoudre(hote, { all: true }), signal);
  if (!adresses.length || adresses.some(({ address, family }) => !publique(address, family)))
    throw Object.assign(new Error('Adresse de flux interdite.'), { statut: 400 });
  signal.throwIfAborted();
  return adresses;
}

export function verifierHotePublic(url, signal, resoudre = lookup) {
  return adressesPubliques(url, resoudre, signal);
}

// Les photos d’article dépassent souvent 512 Kio (#744). Le cache des miniatures est borné en octets (publication.js).
export const TAILLE_IMAGE = 3 * 1024 * 1024;
const TYPES_IMAGES = new Set(['image/jpeg', 'image/png', 'image/webp']);
// Types annoncés par certains serveurs d’images. Seuls les premiers octets décident du format servi.
const TYPES_IMAGES_ANNONCES = new Set([...TYPES_IMAGES, 'image/jpg', 'image/pjpeg', 'application/octet-stream', 'binary/octet-stream']);

export function imageValide({ type, octets } = {}) {
  if (!TYPES_IMAGES.has(type) || !Buffer.isBuffer(octets) || octets.length < 12 || octets.length > TAILLE_IMAGE) return false;
  if (type === 'image/png') return octets.subarray(0, 8).equals(Buffer.from('89504e470d0a1a0a', 'hex'));
  if (type === 'image/jpeg') return octets.subarray(0, 3).equals(Buffer.from('ffd8ff', 'hex'));
  return octets.toString('ascii', 0, 4) === 'RIFF' && octets.toString('ascii', 8, 12) === 'WEBP';
}

// Logos de chaînes : mêmes formats que les miniatures, plus l'icône de site (.ico), vérifiée par sa signature.
const TYPES_LOGOS = new Set([...TYPES_IMAGES, 'image/x-icon', 'image/vnd.microsoft.icon']);
// Le format est reconnu par le contenu (signature), pas par l'en-tête : certains sites servent un PNG sous le nom
// « favicon.ico ». Le type renvoyé est le vrai.
export function typeLogo(octets) {
  if (!Buffer.isBuffer(octets) || octets.length < 12 || octets.length > TAILLE_IMAGE) return null;
  if (octets.subarray(0, 8).equals(Buffer.from('89504e470d0a1a0a', 'hex'))) return 'image/png';
  if (octets.subarray(0, 3).equals(Buffer.from('ffd8ff', 'hex'))) return 'image/jpeg';
  if (octets.toString('ascii', 0, 4) === 'RIFF' && octets.toString('ascii', 8, 12) === 'WEBP') return 'image/webp';
  if (octets.length >= 22 && octets.subarray(0, 4).equals(Buffer.from('00000100', 'hex'))) return 'image/x-icon';
  return null;
}
export function logoValide({ type, octets } = {}) { return TYPES_LOGOS.has(type) && typeLogo(octets) === type; }

// Exportée pour les tests du transport (taille, type, délai) sur un serveur local fictif.
export function requeteEpinglee(url, { adresse, signal, entetes, types, binaire = false }) {
  const tailleMax = binaire ? TAILLE_IMAGE : TAILLE_XML;
  return new Promise((resolve, reject) => {
    const client = url.protocol === 'https:' ? https : http;
    const req = client(url, {
      agent: false, signal, rejectUnauthorized: true, headers: entetes, family: adresse.family, autoSelectFamily: false,
      // Le nom reste dans Host et dans la vérification TLS. La socket utilise l'IP déjà contrôlée.
      lookup: (_hote, options, finir) => options.all ? finir(null, [adresse]) : finir(null, adresse.address, adresse.family),
    }, (res) => {
      res.on('error', reject);
      const resultat = { statut: res.statusCode, entetes: res.headers };
      if (res.statusCode !== 200) {
        resolve(resultat);
        res.destroy();
        return;
      }
      const type = res.headers['content-type']?.split(';')[0].trim().toLowerCase();
      if (!types.has(type) || Number(res.headers['content-length']) > tailleMax ||
          ![undefined, 'identity'].includes(res.headers['content-encoding'])) {
        reject(new Error('Réponse de flux invalide.'));
        res.destroy();
        return;
      }
      let total = 0;
      const morceaux = [];
      res.on('data', (bloc) => {
        total += bloc.length;
        if (total > tailleMax) res.destroy(new Error('Flux trop volumineux.'));
        else morceaux.push(bloc);
      });
      res.on('end', () => {
        try {
          const octets = Buffer.concat(morceaux, total);
          resolve(binaire ? { ...resultat, type, octets } :
            { ...resultat, type, texte: decoderTexte(octets, res.headers['content-type']) });
        }
        catch (e) { reject(e); }
      });
    });
    req.on('error', reject);
    req.end();
  });
}

// Comportement inspiré de FreshRSS (AGPL-3.0, crédit dans docs/credits-interface.md) ; code propre à Iportail.
// Attente demandée par un serveur qui limite le débit (429, 503) : en-tête Retry-After, en secondes ou en date HTTP.
// Sans valeur exploitable, 15 minutes. Bornée à 24 h pour qu'un serveur ne puisse pas suspendre un flux indéfiniment.
const ATTENTE_DEFAUT = 15 * 60_000, ATTENTE_MAX = 24 * 3600_000;
export function delaiRetryAfter(valeur, maintenant = Date.now()) {
  const v = typeof valeur === 'string' ? valeur.trim() : '';
  const ms = /^\d{1,9}$/.test(v) ? Number(v) * 1000 : Date.parse(v) - maintenant;
  return Number.isFinite(ms) ? Math.min(Math.max(ms, 0), ATTENTE_MAX) : ATTENTE_DEFAUT;
}

export async function telechargerFlux(brut, cache = {}, { resoudre = lookup, requete = requeteEpinglee, annulation, accepterHtml = false, maintenant = Date.now } = {}) {
  const delai = AbortSignal.timeout(8000);
  const signal = annulation ? reunirSignaux([delai, annulation]) : delai;
  const types = accepterHtml ? new Set([...TYPES, ...TYPES_HTML]) : TYPES;
  let url = urlPublique(brut);
  // Un déplacement n'est durable que si chaque redirection de la chaîne est permanente (301, 308).
  let permanent = true;
  for (let saut = 0; saut <= 3; saut++) {
    signal.throwIfAborted();
    if (!url) throw Object.assign(new Error('Adresse de flux interdite.'), { statut: 400 });
    const [adresse] = await adressesPubliques(url, resoudre, signal);
    const entetes = { Accept: [...types].join(', '), 'Accept-Encoding': 'identity', 'User-Agent': 'Portail/Actualites' };
    if (cache.url === url.href) {
      if (cache.etag) entetes['If-None-Match'] = cache.etag;
      if (cache.modifie) entetes['If-Modified-Since'] = cache.modifie;
    }
    const r = await requete(url, { adresse, signal, entetes, types });
    if ([301, 302, 303, 307, 308].includes(r.statut)) {
      permanent &&= [301, 308].includes(r.statut);
      url = urlPublique(r.entetes.location, url);
      continue;
    }
    if (r.statut === 304 && cache.url === url.href) return null;
    if (r.statut === 410) throw Object.assign(new Error('Flux supprimé par son éditeur.'), { statut: 410 });
    if ([429, 503].includes(r.statut))
      throw Object.assign(new Error('Flux temporairement limité.'), { statut: r.statut, reessayerApres: delaiRetryAfter(r.entetes['retry-after'], maintenant()) });
    if (r.statut !== 200) break;
    return { url: url.href, texte: r.texte, type: r.type, etag: validateur(r.entetes.etag), modifie: validateur(r.entetes['last-modified']),
      ...(permanent && saut > 0 && { deplace: url.href }) };
  }
  throw new Error('Flux indisponible.');
}

function validateur(v) {
  return typeof v === 'string' && v.length <= 512 && /^[\x20-\x7e]+$/.test(v) ? v : '';
}

// La lecture des métadonnées éditoriales ne suit aucune redirection et réutilise le contrôle DNS des flux.
export async function telechargerPageArticle(brut, { resoudre = lookup, requete = requeteEpinglee, annulation } = {}) {
  const url = urlPublique(brut);
  if (url?.protocol !== 'https:') return null;
  const delai = AbortSignal.timeout(3500);
  const signal = annulation ? reunirSignaux([delai, annulation]) : delai;
  const [adresse] = await adressesPubliques(url, resoudre, signal);
  const types = new Set(TYPES_HTML);
  const entetes = { Accept: TYPES_HTML.join(', '), 'Accept-Encoding': 'identity', 'User-Agent': 'Portail/Actualites' };
  const r = await requete(url, { adresse, signal, entetes, types });
  return r.statut === 200 && types.has(r.type) ? r.texte : null;
}

// Page d’un article pour l’article complet (#872). Même transport épinglé que les flux : adresse publique contrôlée à
// chaque saut, trois redirections au plus, jamais de HTTPS vers HTTP, TLS vérifié, 2 Mio et 8 s au plus.
// En-tête Accept limité au HTML, comme le type « html » de FreshRSS mais sans repli « */* ».
const ACCEPT_PAGE = 'text/html,application/xhtml+xml;q=0.9';
export async function telechargerArticleComplet(brut, { resoudre = lookup, requete = requeteEpinglee, annulation, delai = 8000, maintenant = Date.now } = {}) {
  const minuteur = AbortSignal.timeout(delai);
  const signal = annulation ? reunirSignaux([minuteur, annulation]) : minuteur;
  const types = new Set(TYPES_HTML);
  let url = urlPublique(brut);
  for (let saut = 0; saut <= 3; saut++) {
    signal.throwIfAborted();
    if (!url) throw Object.assign(new Error('Adresse d’article interdite.'), { statut: 400 });
    const [adresse] = await adressesPubliques(url, resoudre, signal);
    const entetes = { Accept: ACCEPT_PAGE, 'Accept-Encoding': 'identity', 'User-Agent': 'Portail/Actualites' };
    const r = await requete(url, { adresse, signal, entetes, types });
    if ([301, 302, 303, 307, 308].includes(r.statut)) {
      const suivante = urlPublique(r.entetes?.location, url);
      url = suivante && !(url.protocol === 'https:' && suivante.protocol === 'http:') ? suivante : null;
      continue;
    }
    if ([429, 503].includes(r.statut))
      throw Object.assign(new Error('Site temporairement limité.'), { statut: r.statut, reessayerApres: delaiRetryAfter(r.entetes?.['retry-after'], maintenant()) });
    return r.statut === 200 && types.has(r.type) ? { url: url.href, texte: r.texte } : null;
  }
  throw new Error('Trop de redirections.');
}

// Collecte des miniatures uniquement, avec DNS épinglé et sans suivre les redirections.
export async function telechargerMiniature(brut, { resoudre = lookup, requete = requeteEpinglee, annulation } = {}) {
  const url = urlPublique(brut);
  if (url?.protocol !== 'https:') return null;
  const delai = AbortSignal.timeout(3000);
  const signal = annulation ? reunirSignaux([delai, annulation]) : delai;
  const [adresse] = await adressesPubliques(url, resoudre, signal);
  const entetes = { Accept: [...TYPES_IMAGES].join(', '), 'Accept-Encoding': 'identity', 'User-Agent': 'Portail/Actualites' };
  const image = await requete(url, { adresse, signal, entetes, types: TYPES_IMAGES_ANNONCES, binaire: true });
  const type = image.statut === 200 ? typeLogo(image.octets) : null;
  return TYPES_IMAGES.has(type) ? { type, octets: image.octets } : null;
}

// Télécharge le logo d'une chaîne : mêmes protections que les miniatures (adresse publique vérifiée, HTTPS, délai court,
// taille bornée, aucune redirection suivie), formats de logo acceptés.
export async function telechargerLogo(brut, { resoudre = lookup, requete = requeteEpinglee, annulation } = {}) {
  const url = urlPublique(brut);
  if (url?.protocol !== 'https:') return null;
  const delai = AbortSignal.timeout(3000);
  const signal = annulation ? reunirSignaux([delai, annulation]) : delai;
  const [adresse] = await adressesPubliques(url, resoudre, signal);
  const entetes = { Accept: [...TYPES_LOGOS].join(', '), 'Accept-Encoding': 'identity', 'User-Agent': 'Portail/Actualites' };
  const image = await requete(url, { adresse, signal, entetes, types: TYPES_LOGOS, binaire: true });
  const type = image.statut === 200 ? typeLogo(image.octets) : null;
  return type ? { type, octets: image.octets } : null;
}
