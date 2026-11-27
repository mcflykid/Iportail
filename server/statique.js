// Service de fichiers statiques : liste blanche d'extensions, anti-traversée de dossiers.
import { createReadStream, readdirSync, readFileSync, realpathSync, statSync } from 'node:fs';
import { join, extname, sep, resolve } from 'node:path';
import { createHash } from 'node:crypto';
import { enTetesSecurite, repondreErreur } from './securite.js';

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
    if (e.isDirectory()) parcourir(chemin); else h.update(e.name).update(readFileSync(chemin));
  } };
  for (const d of dossiers) parcourir(d);
  return h.digest('hex').slice(0, 10);
}

// Les adresses des scripts et feuilles de style portent « ?v=<version> » : après une mise à jour, le navigateur (et le cache de Cloudflare,
// qui impose 4 h) va chercher la nouvelle version tout de suite. La réécriture se fait à l'envoi, dans les fichiers HTML, JS et CSS.
const MOTIF_ADRESSE = /(['"`(])((?:\.{1,2}\/|\/app\/|\/admin\/app\/)[A-Za-z0-9_\/.-]+\.(?:js|css))(['"`)])/g;
export function versionner(texte, version) { return texte.replace(MOTIF_ADRESSE, (_, a, chemin, b) => `${a}${chemin}?v=${version}${b}`); }

export function creerStatique(racine, { cache = 'no-cache', version = null } = {}) {
  const base = realpathSync(racine);
  const reecrits = new Map();   // chemin réel -> { empreinte, corps } (fichiers réécrits, gardés en mémoire)
  return function servir(req, res, cheminRelatif, { csp, cacheReponse = cache } = {}) {
    let rel;
    try { rel = decodeURIComponent(cheminRelatif); } catch { return repondreErreur(res, 400); }
    if (rel.includes('\0') || rel.includes('\\') || rel.split('/').some((s) => s === '..' || s.startsWith('.'))) return repondreErreur(res, 404);
    const type = TYPES[extname(rel).toLowerCase()];
    if (!type) return repondreErreur(res, 404);
    let reel;
    try {
      reel = realpathSync(resolve(join(base, rel)));
      if (reel !== base && !reel.startsWith(base + sep)) return repondreErreur(res, 404);
      const st = statSync(reel);
      if (!st.isFile()) return repondreErreur(res, 404);
      const etag = '"' + createHash('sha1').update(`${st.size}-${st.mtimeMs}`).digest('hex').slice(0, 16) + '"';
      if (version && ['.html', '.js', '.css'].includes(extname(rel).toLowerCase())) {
        // Le contenu envoyé contient « ?v=<version> » : l'ETag doit donc dépendre aussi de la version. Sinon, après une mise à jour
        // qui ne touche pas ce fichier, le navigateur reçoit 304 et garde les anciennes adresses ?v= (ancien JavaScript).
        const etag = '"' + createHash('sha1').update(`${st.size}-${st.mtimeMs}-${version}`).digest('hex').slice(0, 16) + '"';
        let e = reecrits.get(reel);
        if (!e || e.etag !== etag) { const corps = Buffer.from(versionner(readFileSync(reel, 'utf8'), version)); e = { etag, corps }; reecrits.set(reel, e); }
        enTetesSecurite(res, { cache: cacheReponse });
        if (csp) res.setHeader('Content-Security-Policy', csp);
        if (req.headers['if-none-match'] === etag) { res.writeHead(304, { ETag: etag }); return res.end(); }
        res.writeHead(200, { 'Content-Type': type, 'Content-Length': e.corps.length, ETag: etag });
        return req.method === 'HEAD' ? res.end() : res.end(e.corps);
      }
      enTetesSecurite(res, { cache: cacheReponse });
      if (req.headers['if-none-match'] === etag) { res.writeHead(304, { ETag: etag }); return res.end(); }
      res.writeHead(200, { 'Content-Type': type, 'Content-Length': st.size, ETag: etag });
      if (req.method === 'HEAD') return res.end();
      createReadStream(reel).on('error', () => res.destroy()).pipe(res);
    } catch { return repondreErreur(res, 404); }
  };
}
