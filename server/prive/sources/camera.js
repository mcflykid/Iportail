import { creerTransportPrive } from './destinations.js';
import { surFermetureReponse } from '../../securite.js';
// Caméra de la chambre : image fixe lue directement sur la caméra (sans passer par Home Assistant).
// L'adresse (avec ses identifiants éventuels) vient du .env / coffre et ne sort jamais ; le navigateur ne reçoit que l'image,
// seulement avec une session ouverte, sans cache HTTP. « Direct » = une image renouvelée toutes les ~1,2 s par la fenêtre ouverte.
import { request as http } from 'node:http';
import { request as https } from 'node:https';
import { Readable } from 'node:stream';
import { pipeline } from 'node:stream/promises';
import { cacheSource } from '../../sources/commun.js';
import { creerRelaisEmbarque } from './go2rtc-embarque.js';

function nomCameraDepuisCle(cle) {
  const nom = /^CAMERA_([A-Z][A-Z0-9_]{0,23})_(?:URL|RTSP)$/.exec(cle)?.[1];
  return nom && !['LISTE', 'FLUX'].includes(nom) ? nom.toLowerCase() : null;
}

export function nomsCameras(env, { inclureReserves = false } = {}) {
  return [...new Set(['chambre', ...Object.keys(env).flatMap((cle) => {
    const nom = nomCameraDepuisCle(cle);
    return nom && (env[cle] || (inclureReserves && cle.endsWith('_RTSP'))) ? [nom] : [];
  })])].sort();
}

export function nomsCamerasDuCoffre(coffre) {
  return coffre.noms().filter((cle) => cle.endsWith('_RTSP')).map(nomCameraDepuisCle).filter(Boolean);
}

async function relayerMp4(relais, nom, res, repondreErreur, duree, autorise) {
  const controle = new AbortController();
  const annuler = () => controle.abort();
  const retirerAnnulation = surFermetureReponse(res, annuler);
  const ouverture = setTimeout(annuler, 4000);
  const fermeture = setTimeout(annuler, duree);
  let amont, taille = 0;
  const maximum = 128 * 1024 * 1024;
  try {
    amont = await relais.demander('/api/stream.mp4?src=' + encodeURIComponent(nom), controle.signal);
    controle.signal.throwIfAborted();
    clearTimeout(ouverture);
    const type = amont.headers.get('content-type')?.split(';')[0].trim().toLowerCase();
    const encodage = amont.headers.get('content-encoding');
    if (amont.status !== 200 || type !== 'video/mp4' || !amont.body
      || (encodage && encodage.toLowerCase() !== 'identity') || Number(amont.headers.get('content-length')) > maximum)
      return repondreErreur(res, 503);
    if (!autorise()) return repondreErreur(res, 401);
    if (res.destroyed) return;
    res.writeHead(200, { 'Content-Type': 'video/mp4', 'Cache-Control': 'no-store, private, no-transform',
      'X-Accel-Buffering': 'no', 'Referrer-Policy': 'no-referrer', 'X-Content-Type-Options': 'nosniff' });
    res.flushHeaders?.();
    async function* octets() {
      for await (const bloc of amont.body) {
        taille += bloc.byteLength;
        if (taille > maximum || !autorise()) throw new Error('Fin du direct');
        yield bloc;
      }
    }
    await pipeline(Readable.from(octets()), res, { signal: controle.signal });
  } catch {
    if (!res.destroyed && !res.req?.socket?.destroyed) {
      if (res.headersSent) res.destroy();
      else repondreErreur(res, 503);
    }
  } finally {
    annuler();
    if (amont?.body && !amont.body.locked) void amont.body.cancel().catch(() => {});
    clearTimeout(ouverture);
    clearTimeout(fermeture);
    retirerAnnulation();
  }
}

// Deux caméras différentes au plus, avec une seule connexion par source.
export function creerRelaisCamera(env, cameras, duree = 130_000, processus = null) {
  const actifs = new Set();
  let relais = processus;
  if (!relais) {
    try {
      const url = new URL(env.GO2RTC_URL || 'http://go2rtc:1984');
      if (!['https:', 'http:'].includes(url.protocol) || url.username || url.password || url.search || url.hash) throw new Error();
      relais = { demander: (chemin, signal) => fetch(new URL(chemin, url), {
        redirect: 'error', signal, headers: { 'Accept-Encoding': 'identity' },
      }) };
    } catch { /* Configuration invalide : direct indisponible. */ }
  }
  return async (nom, res, repondreErreur, autorise = () => true) => {
    if (!cameras.includes(nom)) return repondreErreur(res, 404);
    if (!autorise()) return repondreErreur(res, 401);
    if (!relais) return repondreErreur(res, 503);
    if (actifs.has(nom) || actifs.size >= 2) return repondreErreur(res, 429);
    actifs.add(nom);
    try { return await relayerMp4(relais, nom, res, repondreErreur, duree, autorise); }
    finally { actifs.delete(nom); }
  };
}

// Lecture HLS (Safari et iPad lisent mal un flux MP4 sans fin) : le portail relaie la liste de lecture et les morceaux de go2rtc, rien d'autre.
// Chemins fixes, paramètres validés, aucune redirection suivie, taille bornée. Deux caméras différentes au plus en même temps.
export function creerRelaisHls(env, cameras, processus = null, options) {
  if (processus) return creerRelaisEmbarque(processus, cameras, options);
  const vus = new Map();                                         // nom → dernier appel de liste de lecture
  const TYPES = { 'stream.m3u8': 'application/vnd.apple.mpegurl', 'playlist.m3u8': 'application/vnd.apple.mpegurl', 'init.mp4': 'video/mp4', 'segment.m4s': 'video/mp4' };
  return (nom, fichier, requete, res, repondreErreur) => {
    if (!cameras.includes(nom)) return repondreErreur(res, 404);
    const maintenant = Date.now();
    for (const [n, t] of vus) if (maintenant - t > 20_000) vus.delete(n);
    if (fichier === 'stream.m3u8') {
      if (!vus.has(nom) && vus.size >= 2) return repondreErreur(res, 429);
      vus.set(nom, maintenant);
    } else if (!vus.has(nom)) return repondreErreur(res, 404);
    else vus.set(nom, maintenant);
    const court = fichier.split('/').at(-1);
    let url;
    try {
      url = new URL(env.GO2RTC_URL || 'http://go2rtc:1984');
      if (!['https:', 'http:'].includes(url.protocol) || url.username || url.password || url.search || url.hash) throw new Error();
      if (fichier === 'stream.m3u8') { url = new URL('/api/stream.m3u8', url); url.searchParams.set('src', nom); url.searchParams.set('mp4', ''); }
      else {
        const id = requete.get('id'), n = requete.get('n');
        if (!/^[A-Za-z0-9]{1,16}$/.test(id ?? '') || (n !== null && !/^\d{1,9}$/.test(n))) return repondreErreur(res, 400);
        url = new URL('/api/' + fichier, url); url.searchParams.set('id', id); if (n !== null) url.searchParams.set('n', n);
      }
    } catch { return repondreErreur(res, 503); }
    const ouvrir = url.protocol === 'https:' ? https : http;
    const echouer = () => {
      if (!res.destroyed && !res.req?.socket?.destroyed)
        return res.headersSent ? res.destroy() : repondreErreur(res, 503);
    };
    const amont = ouvrir(url, { method: 'GET', timeout: 8000 }, (r) => {
      if (r.statusCode !== 200) { r.destroy(); return echouer(); }
      const morceaux = []; let taille = 0;
      r.on('data', (m) => { taille += m.length; if (taille > 6 * 1024 * 1024) { r.destroy(); return echouer(); } morceaux.push(m); });
      r.on('error', echouer);
      r.on('end', () => {
        if (res.headersSent || res.destroyed || res.req?.socket?.destroyed) return;
        const corps = Buffer.concat(morceaux, taille);
        res.writeHead(200, { 'Content-Type': TYPES[court], 'Content-Length': corps.length, 'Cache-Control': 'no-store, private',
          'Referrer-Policy': 'no-referrer', 'X-Content-Type-Options': 'nosniff' });
        res.end(corps);
      });
    });
    surFermetureReponse(res, () => amont.destroy());
    amont.once('timeout', () => amont.destroy(new Error('Flux indisponible')));
    amont.once('error', echouer);
    amont.end();
  };
}

const LIMITE = 3 * 1024 * 1024;

export function creerCamera(env, appeler, nom = 'chambre', processus = null) {
  const brut = env['CAMERA_' + nom.toUpperCase() + '_URL'];
  const embarquee = !brut && processus?.cameras?.includes(nom);
  if (!brut && !embarquee) return null;
  let url;
  try { url = new URL(embarquee ? '/api/frame.jpeg?src=' + encodeURIComponent(nom) : brut, embarquee ? processus.origine : undefined); } catch { return null; }
  if (!['http:', 'https:'].includes(url.protocol)) return null;
  const headers = {};
  if (url.username || url.password) {                                // identifiants dans l'adresse : passés en-tête, jamais dans l'URL appelée
    try { headers.Authorization = 'Basic ' + Buffer.from(decodeURIComponent(url.username) + ':' + decodeURIComponent(url.password)).toString('base64'); }
    catch { return null; }
    url.username = ''; url.password = '';
  }
  appeler ??= creerTransportPrive(url);
  async function charger() {
    const signal = AbortSignal.timeout(4000);
    const r = await (embarquee ? processus.demander(url.pathname + url.search, signal)
      : appeler(url, { headers, redirect: 'error', signal }));
    const type = (r.headers.get('content-type') || '').split(';')[0].trim().toLowerCase();
    if (!r.ok || type !== 'image/jpeg' || Number(r.headers.get('content-length')) > LIMITE) {
      try { await r.body?.cancel(); } catch { /* Conserver le statut de la réponse. */ }
      throw Object.assign(new Error('Image de la caméra indisponible'), { statutHttp: r.status });
    }
    const morceaux = []; let taille = 0;
    for await (const m of r.body) { taille += m.byteLength; if (taille > LIMITE) throw new Error('Image trop volumineuse'); morceaux.push(m); }
    return Buffer.concat(morceaux, taille);
  }
  // Le JPEG sert aussi de direct lorsque la vidéo est indisponible.
  // Une image de caméra doit rester fraîche : pas de dernière image servie pendant le renouvellement.
  return cacheSource(charger, null, { duree: 900, enFond: false });
}
