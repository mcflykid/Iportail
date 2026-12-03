import { entetesReleve } from './releve.js';
// Outils de sécurité communs aux deux écoutes (publique et administration).
import { timingSafeEqual } from 'node:crypto';
import { isIP } from 'node:net';

// Politique de contenu stricte : rien d'extérieur, aucun script ni style en ligne.
export const CSP = [
  "default-src 'none'",
  "script-src 'self'",
  "style-src 'self'",
  "img-src 'self' data: blob:",   // blob: pour l'image de la caméra reçue par le portail (jamais une adresse externe)
  "media-src 'self'",             // flux vidéo + son de la caméra, relayé par le portail
  "font-src 'self'",
  "connect-src 'self'",
  "manifest-src 'self'",
  "base-uri 'none'",
  "form-action 'self'",
  "frame-ancestors 'none'",
].join('; ');

let hsts = false;
export const configurerHsts = (v) => { hsts = Boolean(v); };

// Adresse du visiteur. Derrière Cloudflare, l'adresse de la connexion est celle du tunnel : on lit alors
// CF-Connecting-IP, mais seulement si TRUST_PROXY=1 (conteneur joignable uniquement par le tunnel) et si la valeur est une vraie adresse IP.
// En plus : l'en-tête n'est lu que si l'adresse de la connexion (le pair) figure dans la liste explicite `autorises` (variable PROXY_AUTORISES,
// adresses du réseau de transit séparées par des virgules). Sans pair autorisé, l'en-tête est ignoré (jamais de confiance par défaut).
const sansMappage = (a) => String(a || '').trim().toLowerCase().replace(/^::ffff:/, '');   // IPv4 mappée en IPv6 : ::ffff:192.0.2.2 → 192.0.2.2
export function listeAutorisee(texte) { return new Set(String(texte || '').split(',').map(sansMappage).filter((a) => isIP(a))); }
export function adresseDuTunnel(req, { proxyFiable = false, autorises = new Set() } = {}) {
  const pair = sansMappage(req.socket.remoteAddress);
  if (proxyFiable && autorises.has(pair)) {
    const v = req.headers['cf-connecting-ip'];
    if (typeof v === 'string' && isIP(v.trim())) return v.trim();
  }
  return null;
}
export function ipClient(req, confiance) {
  return adresseDuTunnel(req, confiance) || req.socket.remoteAddress || '?';
}

// Clé des limiteurs d'essais. Une adresse IPv4 reste telle quelle. Une adresse IPv6 est ramenée à son préfixe /64 :
// un abonné reçoit en général tout un /64, donc il pourrait sinon prendre une adresse neuve à chaque essai et
// repartir de zéro. Ne sert qu'aux compteurs, jamais au journal (qui garde l'adresse complète).
export function cleAdresse(adresse) {
  const a = sansMappage(adresse).split('%')[0];               // sans identifiant de zone (fe80::1%eth0)
  if (isIP(a) !== 6) return a || '?';
  const double = a.includes('::');
  const [g, d = ''] = a.split('::');
  const gauche = g ? g.split(':') : [], droite = double && d ? d.split(':') : [];
  const taille = (l) => l.reduce((n, x) => n + (x.includes('.') ? 2 : 1), 0);   // une IPv4 finale compte pour deux groupes
  const groupes = [...gauche, ...(double ? Array(8 - taille(gauche) - taille(droite)).fill('0') : []), ...droite];
  return groupes.slice(0, 4).map((x) => parseInt(x, 16).toString(16)).join(':') + '::/64';
}

export function enTetesSecurite(res, { cache = 'no-store' } = {}) {
  if (hsts) res.setHeader('Strict-Transport-Security', 'max-age=15552000');
  res.setHeader('Content-Security-Policy', CSP);
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('X-Frame-Options', 'DENY');
  res.setHeader('Referrer-Policy', 'no-referrer');
  res.setHeader('Cross-Origin-Opener-Policy', 'same-origin');
  res.setHeader('Cross-Origin-Resource-Policy', 'same-origin');
  res.setHeader('Permissions-Policy', 'camera=(), microphone=(), geolocation=(), payment=(), usb=()');
  // Le portail n'est pas fait pour être indexé (même consigne qu'avant).
  res.setHeader('X-Robots-Tag', 'noindex, nofollow, noarchive, nosnippet, noimageindex');
  res.setHeader('Cache-Control', cache);
}

export function repondreJson(res, statut, objet, extra = {}) {
  const corps = Buffer.from(JSON.stringify(objet));
  res.writeHead(statut, {
    'Content-Type': 'application/json; charset=utf-8',
    'Content-Length': corps.length,
    // Âge du relevé servi par les sources de widgets et échec éventuel de la dernière collecte.
    ...(statut < 300 ? entetesReleve() : {}),
    ...extra,
  });
  res.end(corps);
}

export function repondreErreur(res, statut, message = '') {
  const textes = { 400: 'Requête invalide', 401: 'Connexion requise', 403: 'Refusé', 404: 'Introuvable', 405: 'Méthode non autorisée', 409: 'Conflit', 413: 'Trop volumineux', 429: 'Trop de tentatives', 500: 'Erreur interne', 503: 'Indisponible' };
  repondreJson(res, statut, { erreur: message || textes[statut] || 'Erreur' });
}

// Une réponse HTTP encore en file n'a pas de socket propre et peut ne jamais
// émettre « close ». Le transport de la requête couvre aussi ce cas.
const fermeturesTransport = new WeakMap();
export function surFermetureReponse(res, annuler) {
  const transport = res.req?.socket;
  if (res.destroyed || transport?.destroyed) {
    annuler();
    return () => {};
  }
  let abonnements;
  if (typeof transport?.once === 'function') {
    abonnements = fermeturesTransport.get(transport);
    if (!abonnements) {
      abonnements = new Set();
      fermeturesTransport.set(transport, abonnements);
      transport.once('close', () => { for (const executer of abonnements) executer(); });
    }
  }
  const retirer = () => {
    abonnements?.delete(executer);
    res.off?.('close', executer);
  };
  const executer = () => {
    retirer();
    annuler();
  };
  abonnements?.add(executer);
  res.once?.('close', executer);
  return retirer;
}

export const DELAI_CORPS_REQUETE = 15_000;
export const DELAI_CORPS_TRANSFERT = 185_000;

// Node borne la réception par écoute. Le routeur garde en plus une borne par requête.
export function bornerReceptionCorps(req, res) {
  let minuteur;
  const arreter = () => clearTimeout(minuteur);
  const programmer = delai => {
    arreter();
    if (req.complete || req.destroyed) return;
    minuteur = setTimeout(() => {
      if (req.complete || req.destroyed) return;
      if (res.headersSent) return req.destroy();
      res.writeHead(408, { Connection: 'close', 'Cache-Control': 'no-store' });
      res.end(() => req.destroy());
    }, delai);
    minuteur.unref();
  };
  req.once('end', arreter);
  req.once('close', arreter);
  programmer(DELAI_CORPS_REQUETE);
  return () => programmer(DELAI_CORPS_TRANSFERT);
}

// Lecture d'un corps JSON borné (protège la mémoire).
export function lireJson(req, limite = 256 * 1024) {
  return new Promise((resolve, reject) => {
    const type = (req.headers['content-type'] || '').split(';')[0].trim().toLowerCase();
    if (type !== 'application/json') return reject(Object.assign(new Error('type'), { statut: 400 }));
    let taille = 0;
    const morceaux = [];
    req.on('data', (c) => {
      taille += c.length;
      if (taille > limite) {
        reject(Object.assign(new Error('taille'), { statut: 413 }));
        req.destroy();
        return;
      }
      morceaux.push(c);
    });
    req.on('end', () => {
      try { resolve(JSON.parse(Buffer.concat(morceaux).toString('utf8'))); }
      catch { reject(Object.assign(new Error('json'), { statut: 400 })); }
    });
    req.on('error', reject);
  });
}

export function egalSansFuite(a, b) {
  const x = Buffer.from(String(a));
  const y = Buffer.from(String(b));
  return x.length === y.length && timingSafeEqual(x, y);
}

// Limiteur simple en mémoire : au plus `max` essais par `fenetreMs`, puis blocage.
export function creerLimiteur({ max, fenetreMs }) {
  const essais = new Map();
  return {
    verifier(cle) {
      const maintenant = Date.now();
      const e = essais.get(cle);
      if (!e || maintenant - e.debut > fenetreMs) return { ok: true };
      if (e.n >= max) return { ok: false, reessayerMs: fenetreMs - (maintenant - e.debut) };
      return { ok: true };
    },
    echec(cle) {
      const maintenant = Date.now();
      const e = essais.get(cle);
      if (!e || maintenant - e.debut > fenetreMs) essais.set(cle, { n: 1, debut: maintenant });
      else e.n += 1;
      if (essais.size > 5000) for (const [k, v] of essais) if (maintenant - v.debut > fenetreMs) essais.delete(k);
    },
    reussite(cle) { essais.delete(cle); },
  };
}
