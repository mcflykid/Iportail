// L’atelier tourne sous le même UID que Node, dans le même conteneur. Son socket est dans un dossier privé éphémère.
import { spawn } from 'node:child_process';
import { createHmac, randomBytes } from 'node:crypto';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { request } from 'node:http';
import { once } from 'node:events';
import { fileURLToPath } from 'node:url';
import { setTimeout as attendre } from 'node:timers/promises';

const lanceur = fileURLToPath(new URL('./serveur/portail.py', import.meta.url));
const entree = '/admin/atelier3d/';
const notifications = new Set(['/admin/api/prive/notifications/atelier3d/alertes', '/admin/api/prive/notifications/atelier3d/bilans']);
const pages = new Set(['/imprimante.html', '/login', '/logout', '/mur', '/about', '/conditions', '/cookies', '/credits']);
const generique = (res, statut) => { res.writeHead(statut, { 'Cache-Control': 'no-store' }); res.end(); };

export function creerModule({ env, dossierDonnees, journal }) {
  const mode = env.ATELIER3D_MODE;
  if (!['actif', 'demo'].includes(mode)) return null;
  const origine = (env.COOKIE_SECURE === '1' ? 'https' : 'http') + '://atelier.invalid';
  const preuveSecrete = randomBytes(32).toString('hex');
  let enfant, demarrage, arret, fermeture, ferme = false, attendreAvant = 0;

  function preuveInterne(method, path, sessionId = '') {
    const timestamp = Math.floor(Date.now() / 1000);
    const nonce = randomBytes(16).toString('hex');
    const signature = createHmac('sha256', Buffer.from(preuveSecrete, 'hex'))
      .update(`${timestamp}\n${nonce}\n${method}\n${path}\n${sessionId}`).digest('hex');
    return `${timestamp}.${nonce}.${signature}`;
  }

  async function lancer() {
    const dossier = await mkdtemp(join(tmpdir(), 'nx3d-'));
    // Le chemin des sockets Unix est limité à 104 octets sur macOS.
    const socket = join(dossier, 's');
    const proc = spawn(env.ATELIER3D_PYTHON || 'python3', ['-B', lanceur, mode, socket], {
      stdio: ['ignore', 'ignore', 'ignore'], env: {
        PATH: process.env.PATH, LANG: 'C.UTF-8', HOME: resolve(dossierDonnees, 'atelier3d'),
        ATELIER3D_DONNEES: resolve(dossierDonnees, 'atelier3d'), PUBLIC_ORIGIN: origine,
        ATELIER3D_INTEGRE: '1', PORTAIL_INTERNAL_SECRET: preuveSecrete,
        HOME_URL: '', TZ: env.TZ || 'Europe/Paris', PYTHONNOUSERSITE: '1',
      },
    });
    enfant = proc;
    const fin = once(proc, 'close').catch(() => {}).finally(async () => {
      if (enfant === proc) { enfant = null; demarrage = null; attendreAvant = Date.now() + 5000; }
      await rm(dossier, { recursive: true, force: true });
    });
    fermeture = fin;
    const limite = Date.now() + 8000;
    while (!ferme && enfant === proc && Date.now() < limite) {
      const ok = await new Promise(resolve => {
        const path = '/imprimante-api/health';
        const q = request({ socketPath: socket, path, timeout: 400,
          headers: { 'X-Iportail-Internal-Proof': preuveInterne('GET', path) } }, r => {
          r.resume(); resolve(r.statusCode === 200);
        });
        q.on('error', () => resolve(false)).on('timeout', () => q.destroy()).end();
      });
      if (ok) return socket;
      await attendre(80);
    }
    proc.kill();
    throw new Error('Démarrage de l’atelier indisponible');
  }

  async function connexion() {
    if (ferme || Date.now() < attendreAvant) throw new Error('Atelier indisponible');
    if (!demarrage) demarrage = lancer().catch(e => {
      demarrage = null; attendreAvant = Date.now() + 5000;
      if (!ferme) journal('[atelier3d] Moteur Python indisponible.');
      throw e;
    });
    return demarrage;
  }

  async function lireReleve(cle) {
    const socketPath = await connexion();
    return new Promise((resolve, reject) => {
      const path = '/interne/releve' + (cle ? '?' + new URLSearchParams({ printer: cle }) : '');
      const req = request({ socketPath, path,
        headers: { 'X-Iportail-Internal-Proof': preuveInterne('GET', path) },
        signal: AbortSignal.timeout(5000) }, async r => {
        try {
          if (r.statusCode !== 200) {
            r.resume();
            throw Object.assign(new Error('Relevé indisponible'), { diagnostic: r.statusCode === 404 ? 'imprimante_introuvable' : 'transport_indisponible' });
          }
          const morceaux = [];
          let taille = 0;
          for await (const m of r) {
            if ((taille += m.length) > 64 * 1024) throw new Error('Relevé trop grand');
            morceaux.push(m);
          }
          resolve(JSON.parse(Buffer.concat(morceaux)));
        } catch (e) { reject(e); }
      });
      req.on('error', reject).end();
    });
  }

  async function servir(req, res, url, contexte = {}) {
    let socketPath;
    try { socketPath = await connexion(); } catch { return generique(res, 503); }
    if (res.destroyed) return;
    const path = (url.pathname === entree ? '/imprimante.html' : url.pathname) + url.search;
    const sessionId = typeof contexte.sessionId === 'string' && /^[a-f0-9]{64}$/.test(contexte.sessionId)
      ? contexte.sessionId : '';
    const headers = { host: 'atelier.invalid', 'X-Iportail-Internal-Proof': preuveInterne(req.method, path, sessionId) };
    if (sessionId) headers['X-Iportail-Session'] = sessionId;
    for (const key of ['content-type', 'content-length', 'accept', 'range', 'if-none-match', 'x-action-ticket', 'x-printer-key', 'x-camera-viewer', 'x-capture-state', 'x-csrf']) {
      if (req.headers[key]) headers[key] = req.headers[key];
    }
    if (req.headers.origin) headers.origin = origine;
    const appel = request({ socketPath, path, method: req.method, headers, timeout: 120000 }, r => {
      const retour = { 'Cache-Control': 'private, no-store', 'X-Content-Type-Options': 'nosniff',
        'Referrer-Policy': 'same-origin', 'X-Frame-Options': 'SAMEORIGIN' };
      for (const key of ['content-type', 'content-length', 'content-disposition', 'content-range', 'retry-after', 'content-security-policy']) {
        if (r.headers[key]) retour[key] = r.headers[key];
      }
      if (r.headers.location) {
        let dest;
        try { dest = new URL(r.headers.location, origine); } catch { /* réponse invalide du module */ }
        if (dest?.origin !== origine) { r.resume(); return generique(res, 502); }
        retour.location = dest.pathname === '/imprimante.html' || dest.pathname === '/' ? entree : dest.pathname + dest.search;
      }
      res.writeHead(r.statusCode, retour);
      r.on('error', () => res.destroy()).pipe(res);
    });
    appel.on('error', () => res.headersSent ? res.destroy() : generique(res, 503));
    appel.on('timeout', () => appel.destroy());
    res.once('close', () => appel.destroy());
    req.pipe(appel);
  }

  async function arreter() {
    ferme = true;
    if (arret) return arret;
    arret = (async () => {
      if (!enfant && demarrage) await demarrage.catch(() => {});
      const proc = enfant;
      if (!proc) return;
      proc.kill('SIGTERM');
      const limite = setTimeout(() => proc.kill('SIGKILL'), 5000);
      try { await fermeture; } finally { clearTimeout(limite); }
    })();
    return arret;
  }
  return { demo: mode === 'demo', lireReleve, servir, arreter,
    exigeCsrf: p => notifications.has(p) || decodeURIComponent(p) === '/imprimante-api/account/configure',
    accepte: p => p === entree || notifications.has(p) || pages.has(p) || (p.startsWith('/imprimante-api/') && !p.startsWith('/imprimante-api/portail/')) };
}
