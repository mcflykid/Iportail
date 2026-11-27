import { lookup } from 'node:dns/promises';
import { isIP } from 'node:net';
import { request as requeteHttp } from 'node:http';
import { request as requeteHttps } from 'node:https';
import { adresseValide, enteteAuthValide } from './validation.js';

export const LIMITE_REPONSE = 1024 * 1024;
export const DELAI_RESEAU = 3500;
const TYPES_IMAGE = new Set(['image/jpeg', 'image/png', 'image/webp']);
function querySansSecret(search) {
  for (const cle of new URLSearchParams(search).keys()) if (/(?:api.?key|token|password|passwd|secret|auth|sid|session|credential)/i.test(cle)) return false;
  return true;
}

function adresseIPValide(ip) { return adresseValide(ip.includes(':') ? `http://[${ip}]` : `http://${ip}`); }
function estLocale(ip) {
  if (!adresseIPValide(ip)) return false;
  const v4 = ip.match(/^(\d+)\.(\d+)\.(\d+)\.(\d+)$/);
  if (v4) { const [a, b] = v4.slice(1).map(Number); return a === 10 || a === 127 || a === 192 && b === 168 || a === 172 && b >= 16 && b <= 31 || a === 169 && b === 254; }
  const h = ip.toLowerCase();
  return h === '::1' || /^(?:fc|fd)/.test(h) || /^fe[89ab]/.test(h) || h.startsWith('::ffff:127.');
}
async function resoudreAdresse(hote, resoudre) {
  if (isIP(hote)) {
    if (!adresseIPValide(hote)) throw new Error('Adresse refusée');
    return [{ address: hote, family: isIP(hote) }];
  }
  const adresses = await resoudre(hote, { all: true, verbatim: true });
  if (!Array.isArray(adresses) || !adresses.length || adresses.some((x) => !x || isIP(x.address) === 0 || !adresseIPValide(x.address))) throw new Error('Adresse refusée');
  return adresses;
}
function corpsLimite(reponse, limite) {
  return new Promise((resolve, reject) => {
    const morceaux = [];
    let taille = 0;
    reponse.on('data', (morceau) => {
      taille += morceau.length;
      if (taille > limite) { reponse.destroy(); reject(new Error('Réponse trop grande')); return; }
      morceaux.push(morceau);
    });
    reponse.on('end', () => resolve(Buffer.concat(morceaux, taille)));
    reponse.on('error', reject);
  });
}
function attendreAvecLimite(promesse, delai, signal) {
  return new Promise((resolve, reject) => {
    const nettoyer = () => { clearTimeout(timer); signal?.removeEventListener('abort', annuler); };
    const annuler = () => { nettoyer(); reject(new Error('Délai dépassé')); };
    const timer = setTimeout(() => { nettoyer(); reject(new Error('Délai DNS dépassé')); }, delai);
    if (signal?.aborted) return annuler();
    signal?.addEventListener('abort', annuler, { once: true });
    Promise.resolve(promesse).then((v) => { nettoyer(); resolve(v); }, (e) => { nettoyer(); reject(e); });
  });
}
async function recevoir(url, { resoudre = lookup, limite = LIMITE_REPONSE, delai = DELAI_RESEAU, accepte, headers = {}, signal, methode = 'GET', corps, certificatLocal = false, cookieRetour }) {
  if (!adresseValide(`${url.origin}${url.pathname}`) || url.username || url.password || url.hash || url.href.length > 2048 || !querySansSecret(url.search) || !Number.isInteger(limite) || limite < 1 || limite > LIMITE_REPONSE || !Number.isInteger(delai) || delai < 1 || delai > 4000) throw new Error('Requête refusée');
  const hote = url.hostname.replace(/^\[|\]$/g, '');
  const résolution = resoudreAdresse(hote, resoudre);
  const pins = isIP(hote) ? await résolution : await attendreAvecLimite(résolution, delai, signal);
  if (certificatLocal && (url.protocol !== 'https:' || pins.some((p) => !estLocale(p.address)))) throw new Error('Certificat local refusé');
  const pin = pins[0];
  return new Promise((resolve, reject) => {
    const protocol = url.protocol === 'https:' ? 'https:' : 'http:';
    const options = { protocol, hostname: url.hostname, port: url.port || undefined, path: url.pathname + url.search,
      method: methode, headers: { accept: accepte, ...headers }, timeout: delai,
      ...(certificatLocal ? { rejectUnauthorized: false } : {}), ...(signal ? { signal } : {}), ...(isIP(url.hostname.replace(/^\[|\]$/g, '')) ? {} : {
        lookup: (_hostname, options, callback) => options?.all
          ? callback(null, [{ address: pin.address, family: pin.family }])
          : callback(null, pin.address, pin.family),
      }) };
    const req = (protocol === 'https:' ? requeteHttps : requeteHttp)(options, async (res) => {
      try {
        if (res.statusCode < 200 || res.statusCode >= 300 || Number(res.headers['content-length']) > limite) throw new Error('Réponse refusée');
        const type = String(res.headers['content-type'] ?? '').split(';', 1)[0].trim().toLowerCase();
        if (!accepte.split(',').includes(type)) throw new Error('Type de réponse refusé');
        const octets = await corpsLimite(res, limite);
        resolve({ octets, type, ...(cookieRetour ? { cookies: res.headers['set-cookie'] ?? [] } : {}) });
      } catch { req.destroy(); reject(new Error('Réponse de service indisponible')); }
    });
    req.on('timeout', () => req.destroy(new Error('Délai dépassé')));
    req.on('error', () => reject(new Error('Service indisponible')));
    req.end(corps);
  });
}

function depuisUrl(adresse) { try { const u = new URL(adresse); if (!adresseValide(`${u.origin}${u.pathname}`) || u.username || u.password || u.hash || u.href.length > 2048 || !querySansSecret(u.search)) throw new Error(); return u; } catch { throw new Error('Adresse de service invalide'); } }
function verifierOrigine(url, origines) {
  if (!Array.isArray(origines) || !origines.length || !origines.includes(url.origin)) throw new Error('Origine non autorisée');
}

async function lireJsonInterne(adresse, { originesAutorisees, resoudre, limite = LIMITE_REPONSE, delai = DELAI_RESEAU, headers = {}, signal, certificatLocal = false, autoriserCookie = false } = {}) {
  const url = depuisUrl(adresse);
  verifierOrigine(url, originesAutorisees);
  const sansCookies = Object.fromEntries(Object.entries(headers).filter(([n]) => !/^cookie$/i.test(n)));
  validerEntetes(sansCookies);
  if (!autoriserCookie && Object.keys(headers).some((n) => /^cookie$/i.test(n))) throw new Error('En-têtes refusés');
  const { octets } = await recevoir(url, { resoudre, limite, delai, signal, certificatLocal, accepte: 'application/json', headers });
  try { return JSON.parse(octets.toString('utf8')); } catch { throw new Error('Réponse JSON invalide'); }
}
export function requeteJson(adresse, options = {}) {
  const delai = options.delai ?? DELAI_RESEAU;
  return lireJsonInterne(adresse, { ...options, signal: options.signal ?? AbortSignal.timeout(delai) });
}
export function requeteJsonSession(adresse, options = {}) { return lireJsonInterne(adresse, { ...options, autoriserCookie: true }); }

function validerEntetes(headers) {
  if (!headers || typeof headers !== 'object' || Array.isArray(headers)) throw new Error('En-têtes refusés');
  for (const [nom, valeur] of Object.entries(headers)) {
    if (nom === 'ocs-apirequest' && valeur === 'true') continue;
    if (!enteteAuthValide(nom) || typeof valeur !== 'string' || valeur.length > 2048 || /[\r\n\u0000]/.test(valeur)) throw new Error('En-têtes refusés');
  }
}

export async function requeteHtml(adresse, { originesAutorisees, resoudre, limite = LIMITE_REPONSE, delai = DELAI_RESEAU } = {}) {
  const url = depuisUrl(adresse);
  verifierOrigine(url, originesAutorisees);
  const signal = AbortSignal.timeout(delai);
  const { octets } = await recevoir(url, { resoudre, limite, delai, signal, accepte: 'text/html' });
  const texte = octets.toString('utf8');
  const titre = texte.match(/<title\b[^>]*>([^<]{1,160})<\/title\s*>/i)?.[1]?.trim().replace(/\s+/g, ' ');
  const lien = texte.match(/<link\b(?=[^>]*\brel\s*=\s*['"]?[^'">]*icon)(?=[^>]*\bhref\s*=\s*(['"])(.*?)\1)[^>]*>/i)?.[2];
  let icone;
  if (lien) {
    try { const candidate = new URL(lien, url); if (candidate.origin === url.origin && ['http:', 'https:'].includes(candidate.protocol)) icone = candidate.href; } catch { /* icône invalide ignorée */ }
  }
  return { texte, ...(titre ? { titre } : {}), ...(icone ? { icone } : {}) };
}

export async function requeteImage(adresse, { originesAutorisees, resoudre, limite = LIMITE_REPONSE, delai = DELAI_RESEAU } = {}) {
  const url = depuisUrl(adresse);
  verifierOrigine(url, originesAutorisees);
  const signal = AbortSignal.timeout(delai);
  const { octets, type } = await recevoir(url, { resoudre, limite, delai, signal, accepte: [...TYPES_IMAGE].join(',') });
  return { octets, type };
}

export async function ouvrirSession(adresse, { originesAutorisees, resoudre, delai = DELAI_RESEAU, cheminConnexion, cookie, nomChampUtilisateur, nomChampMotDePasse, utilisateur, motDePasse, signal, certificatLocal = false } = {}) {
  const base = depuisUrl(adresse); verifierOrigine(base, originesAutorisees);
  if (typeof cheminConnexion !== 'string' || !cheminConnexion.startsWith('/') || typeof cookie !== 'string' || !/^[A-Za-z0-9_-]{1,64}$/.test(cookie)) throw new Error('Session refusée');
  const url = new URL(cheminConnexion, base);
  if (url.origin !== base.origin || url.search || url.hash) throw new Error('Session refusée');
  const body = JSON.stringify({ [nomChampUtilisateur]: utilisateur, [nomChampMotDePasse]: motDePasse });
  const reponse = await recevoir(url, { resoudre, delai, signal, accepte: 'application/json', methode: 'POST', corps: body,
    headers: { 'content-type': 'application/json' }, cookieRetour: true, certificatLocal });
  const entete = reponse.cookies.find((x) => x.startsWith(`${cookie}=`));
  if (!entete) throw new Error('Session refusée');
  const valeur = entete.slice(cookie.length + 1).split(';', 1)[0];
  if (!valeur || /[;\r\n\u0000]/.test(valeur)) throw new Error('Session refusée');
  return `${cookie}=${valeur}`;
}

export async function ouvrirSessionEntete(adresse, { originesAutorisees, resoudre, delai = DELAI_RESEAU, cheminConnexion, nomChampMotDePasse,
  cheminJeton, entete, motDePasse, utilisateur, nomChampUtilisateur, signal, certificatLocal = false } = {}) {
  const base = depuisUrl(adresse); verifierOrigine(base, originesAutorisees);
  if (typeof cheminConnexion !== 'string' || !cheminConnexion.startsWith('/') || !/^(?:authorization|x-[a-z0-9-]{1,60})$/i.test(entete ?? '')) throw new Error('Session refusée');
  const url = new URL(cheminConnexion, base);
  if (url.origin !== base.origin || url.search || url.hash) throw new Error('Session refusée');
  const corps = JSON.stringify({ [nomChampMotDePasse]: motDePasse,
    ...(nomChampUtilisateur ? { [nomChampUtilisateur]: utilisateur } : {}) });
  const { octets } = await recevoir(url, { resoudre, delai, signal, accepte: 'application/json', methode: 'POST', corps,
    headers: { 'content-type': 'application/json' }, certificatLocal });
  let donnees;
  try { donnees = JSON.parse(octets.toString('utf8')); } catch { throw new Error('Session refusée'); }
  let jeton = donnees;
  for (const cle of cheminJeton.split('.')) jeton = jeton && typeof jeton === 'object' ? jeton[cle] : undefined;
  if (typeof jeton !== 'string' || !jeton || jeton.length > 2048 || /[\r\n\u0000]/.test(jeton)) throw new Error('Session refusée');
  return { entete, jeton };
}

export { resoudreAdresse };
