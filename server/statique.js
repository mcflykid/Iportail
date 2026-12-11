// Service de fichiers statiques : liste blanche d'extensions, anti-traversée de dossiers.
import { createReadStream, readdirSync, readFileSync, realpathSync, statSync } from 'node:fs';
import { join, extname, sep, resolve } from 'node:path';
import { createHash, randomBytes } from 'node:crypto';
import { gzipSync } from 'node:zlib';
import { CSP, enTetesSecurite, repondreErreur, surFermetureReponse } from './securite.js';

const TYPES = {
  '.html': 'text/html; charset=utf-8', '.css': 'text/css; charset=utf-8', '.js': 'text/javascript; charset=utf-8',
  '.svg': 'image/svg+xml', '.png': 'image/png', '.jpg': 'image/jpeg', '.webp': 'image/webp', '.ico': 'image/x-icon',
  '.json': 'application/json; charset=utf-8', '.webmanifest': 'application/manifest+json',
};

// Empreinte du contenu des dossiers web : change à chaque modification d'un fichier. Sert de « version » dans les adresses.
export function empreinteDossiers(dossiers) {
  const h = createHash('sha1');
  const parcourir = (d) => { for (const e of readdirSync(d, { withFileTypes: true }).sort((a, b) => a.name.localeCompare(b.name))) {
    const chemin = join(d, e.name);
    if (e.isDirectory()) parcourir(chemin); else if (e.isFile()) h.update(e.name).update(readFileSync(chemin));
  } };
  for (const d of dossiers) parcourir(d);
  return h.digest('hex').slice(0, 10);
}

// Les adresses des scripts et feuilles de style portent « ?v=<version> » : après une mise à jour, le navigateur (et le cache de Cloudflare,
// qui impose 4 h) va chercher la nouvelle version tout de suite. La réécriture se fait à l'envoi, dans les fichiers HTML, JS et CSS.
const MOTIF_ADRESSE = /(['"`(])((?:\.{1,2}\/|\/app\/|\/admin\/app\/)[A-Za-z0-9_\/.-]+\.(?:js|css))(['"`)])/g;
export function versionner(texte, version) { return texte.replace(MOTIF_ADRESSE, (_, a, chemin, b) => `${a}${chemin}?v=${version}${b}`); }

function accepteGzip(entete = '') {
  const poids = new Map();
  for (const valeur of entete.split(',')) {
    const codage = /^\s*(gzip|identity|\*)(?:\s*;\s*q\s*=\s*(0(?:\.\d{0,3})?|1(?:\.0{0,3})?))?\s*$/i.exec(valeur);
    if (codage) poids.set(codage[1].toLowerCase(), Number(codage[2] ?? 1));
  }
  const gzip = poids.get('gzip') ?? poids.get('*') ?? 0;
  return gzip > 0 && gzip >= (poids.get('identity') ?? 0);
}

export function creerStatique(racine, { cache = 'no-cache', version = null, hoteNonce = '', compression = false, transformer } = {}) {
  const base = realpathSync(racine);
  const reecrits = new Map();   // Un corps réécrit et au plus une variante gzip par fichier réel.
  return function servir(req, res, cheminRelatif, { csp, cacheReponse = cache, etagContenu } = {}) {
    let rel;
    try { rel = decodeURIComponent(cheminRelatif); } catch { return repondreErreur(res, 400); }
    if (rel.includes('\0') || rel.includes('\\') || rel.split('/').some((s) => s === '..' || s.startsWith('.'))) return repondreErreur(res, 404);
    const extension = extname(rel).toLowerCase();
    const type = TYPES[extension];
    if (!type) return repondreErreur(res, 404);
    let reel;
    try {
      reel = realpathSync(resolve(join(base, rel)));
      if (reel !== base && !reel.startsWith(base + sep)) return repondreErreur(res, 404);
      const st = statSync(reel);
      if (!st.isFile()) return repondreErreur(res, 404);
      const reecrire = version && (['.html', '.js', '.css'].includes(extension) || transformer && extension === '.webmanifest');
      // Les adresses réécrites changent avec la version, même si le fichier source est identique.
      const identite = `${st.size}-${st.mtimeMs}${reecrire ? '-' + version : ''}`;
      let etag = '"' + (etagContenu ?? createHash('sha1').update(identite).digest('hex').slice(0, 16)) + '"';
      let corps, encodage;
      if (reecrire) {
        let e = reecrits.get(reel);
        if (!e || e.etag !== etag) {
          const texte = versionner(readFileSync(reel, 'utf8'), version);
          const corps = Buffer.from(transformer ? transformer(texte, extension, rel) : texte);
          e = { etag, corps };
          reecrits.set(reel, e);
        }
        corps = e.corps;
        // Niveau rapide et taille bornée pour limiter le coût synchrone au premier accès.
        if (compression && (extension === '.js' || extension === '.css') && corps.length >= 1024 && corps.length <= 512 * 1024) {
          res.setHeader('Vary', 'Accept-Encoding');
          if (accepteGzip(req.headers['accept-encoding'])) {
            if (!Object.hasOwn(e, 'gzip')) {
              // Les feuilles modulaires plus courtes gardent le budget de transfert au niveau 2.
              const gzip = gzipSync(corps, { level: extension === '.css' ? 2 : 1 });
              e.gzip = gzip.length < corps.length ? {
                corps: gzip, etag: '"' + createHash('sha256').update(gzip).digest('hex').slice(0, 24) + '"',
              } : null;
            }
            if (e.gzip) {
              ({ corps, etag } = e.gzip);
              encodage = 'gzip';
            }
          }
        }
      }
      const jsd = extension === '.html' && hoteNonce && req.headers.host?.toLowerCase() === hoteNonce;
      enTetesSecurite(res, { cache: jsd ? 'private, no-store' : cacheReponse });
      const politique = (reecrire && csp) || CSP;
      if (jsd) {
        // Cloudflare reprend le nonce de l’en-tête pour son script. Un 304 pourrait réassocier un nouveau nonce à l’ancien corps.
        const nonce = randomBytes(16).toString('base64');
        res.setHeader('Content-Security-Policy', politique.replace("script-src 'self'", `script-src 'self' 'nonce-${nonce}'`));
      } else {
        if (reecrire && csp) res.setHeader('Content-Security-Policy', csp);
        if (req.headers['if-none-match'] === etag) { res.writeHead(304, { ETag: etag }); return res.end(); }
      }
      res.writeHead(200, { 'Content-Type': type, 'Content-Length': corps?.length ?? st.size,
        ...(encodage && { 'Content-Encoding': encodage }), ...(!jsd && { ETag: etag }) });
      if (req.method === 'HEAD') return res.end();
      if (corps) return res.end(corps);
      const fichier = createReadStream(reel);
      surFermetureReponse(res, () => fichier.destroy());
      fichier.on('error', () => res.destroy()).pipe(res);
    } catch { return repondreErreur(res, 404); }
  };
}
