import { reunirSignaux } from '../../sources/annulation.js';
import { epinglerDestination, origineAutorisee } from './destinations.js';
import { surFermetureReponse } from '../../securite.js';
// Relais vidéo enfant, attaché à la boucle locale du conteneur.
import { randomBytes } from 'node:crypto';
import { setTimeout as attendre } from 'node:timers/promises';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { isAbsolute, join } from 'node:path';

const NOM = /^[a-z][a-z0-9_]{0,23}$/;
const TYPES = {
  'stream.m3u8': ['application/vnd.apple.mpegurl', 'application/x-mpegurl'],
  'hls/playlist.m3u8': ['application/vnd.apple.mpegurl', 'application/x-mpegurl'],
  'hls/init.mp4': ['video/mp4', 'application/octet-stream'],
  'hls/segment.m4s': ['video/mp4', 'video/iso.segment', 'application/octet-stream'],
};
const ROUTES = new Set([...Object.keys(TYPES).map((n) => '/api/' + n), '/api/frame.jpeg', '/api/stream.mp4']);
const TAILLE = 6 * 1024 * 1024;
const note = (statut) => Object.assign(new Error('Direct indisponible.'), { statut });

export function adresseRtsp(adresse) {
  if (typeof adresse !== 'string' || adresse.length > 1024 || /[\x00-\x1f\x7f]/.test(adresse)) throw note(400);
  let url;
  try { url = new URL(adresse); } catch { throw note(400); }
  if (!['rtsp:', 'rtsps:'].includes(url.protocol) || !url.hostname || adresse.includes('#')) throw note(400);
  return url.href;
}

export const MAX_FLUX_RTSP = 8;

export function configGo2rtcEmbarque(sources, port = 1986, motPasse) {
  if (!Number.isInteger(port) || port<1024 || port>65535) throw note(503);
  const liste=Object.entries(sources);
  if (!liste.length || liste.length>MAX_FLUX_RTSP) throw note(503);
  const streams=Object.fromEntries(liste.map(([id,adresse]) => {
    if (!NOM.test(id)) throw note(503);
    try { return [id, adresseRtsp(adresse)]; } catch { throw note(503); }
  }));
  // JSON est un sous-ensemble de YAML. Les sources restent dans ce fichier privé.
  return JSON.stringify({
    app:{modules:['api', 'rtsp', 'hls', 'mp4', 'mjpeg', 'exec', 'ffmpeg']}, log:{level:'error'},
    api:{listen:'127.0.0.1:'+port,allow_paths:['/api', ...ROUTES],
      ...(motPasse ? { username: 'portail', password: motPasse, local_auth: true } : {})},
    exec:{allow_paths:['ffmpeg']},
    rtsp:{listen:''}, webrtc:{listen:''}, streams,
  });
}

export function creerProcessusGo2rtc({ binaire, sources, port = 1986, journal = () => {}, lancer = spawn,
  appeler = fetch, verifier = lancer === spawn, maintenant = Date.now, epingler = lancer === spawn } = {}) {
  if (!binaire || !isAbsolute(binaire)) throw note(503);
  const motPasse = randomBytes(24).toString('hex');
  const entetes = Object.freeze({ Authorization: 'Basic ' + Buffer.from('portail:' + motPasse).toString('base64') });
  configGo2rtcEmbarque(sources,port,motPasse);
  const origine='http://127.0.0.1:'+port;
  let dossier, enfant, preparation, ferme=false, pret=false, prochainEssai=0, echecs=0, debut=0;
  const miseEnRoute=async()=>{
    if (ferme || maintenant()<prochainEssai) throw note(503);
    if (!dossier) {
      const cibles = epingler ? Object.fromEntries(await Promise.all(Object.entries(sources).map(async ([id, adresse]) => {
        const url = new URL(adresse);
        const pin = await epinglerDestination(url, { localeSeulement: true });
        // Pour RTSPS, conserver le nom du certificat. Le relais résout et épingle à nouveau avant sa connexion.
        if (url.protocol === 'rtsp:') url.hostname = pin.family === 6 ? `[${pin.address}]` : pin.address;
        return [id, url.href];
      }))) : sources;
      if (ferme) throw note(503);
      const config = configGo2rtcEmbarque(cibles, port, motPasse);
      dossier=await mkdtemp(join(tmpdir(),'nexus-go2rtc-'));
      await writeFile(join(dossier,'go2rtc.yaml'),config,{mode:0o600,flag:'wx'});
    }
    if (ferme || (enfant && !pret)) throw note(503);
    if (!enfant) {
      debut = maintenant();
      const courant=lancer(binaire,[],{cwd:dossier,stdio:'ignore',env:{PATH:'/usr/bin:/bin'}});
      enfant=courant;
      const invalider=()=>{
        if(enfant!==courant) return;
        enfant=undefined;
        pret = false;
        echecs = maintenant() - debut >= 60_000 ? 1 : Math.min(echecs + 1, 6);
        prochainEssai = maintenant() + Math.min(2000 * 2 ** (echecs - 1), 60_000);
        if (!ferme) { try { journal('[camera] Relais arrêté.'); } catch { /* Journal facultatif. */ } }
      };
      courant.once('error',invalider);
      courant.once('exit',invalider);
      try {
        await once(courant,'spawn');
        if (verifier) {
          for (let i = 0; i < 16 && enfant === courant && !ferme; i++) {
            try {
              const r = await appeler(new URL('/api', origine), { headers: entetes, redirect: 'error', signal: AbortSignal.timeout(175) });
              await r.body?.cancel();
              if (r.status === 200 && enfant === courant) { pret = true; return; }
            } catch { /* Le serveur local peut encore démarrer. */ }
            await attendre(75);
          }
          throw note(503);
        }
        pret = true;
      } catch {
        if (enfant === courant) courant.kill('SIGTERM');
        throw note(503);
      }
    }
  };
  return {
    origine,
    entetes,
    demarrer() {
      preparation ??= miseEnRoute().finally(()=>{ preparation=undefined; });
      return preparation;
    },
    async arreter() {
      ferme=true;
      await preparation?.catch(()=>{});
      if(enfant) {
        const courant=enfant;
        const sortie=once(courant,'exit').catch(()=>{});
        courant.kill('SIGTERM');
        const garde=setTimeout(()=>courant.kill('SIGKILL'),1200);
        try { await sortie; } finally { clearTimeout(garde); }
      }
      if(dossier) await rm(dossier,{recursive:true,force:true});
    },
    async demander(chemin,signal) {
      const url = new URL(chemin, origine);
      if (url.origin !== origine || url.username || url.password || url.hash || !ROUTES.has(url.pathname)) throw note(503);
      await this.demarrer();
      return appeler(url,{method:'GET',headers:entetes,redirect:'error',signal: signal ?? AbortSignal.timeout(3800)});
    },
  };
}

// Les identifiants sont configurés côté serveur après vérification du rôle.
// Adresses RTSP autorisées des caméras demandées (coffre d'abord, puis environnement).
export function sourcesRtspCameras({ env = process.env, coffre, cameras }) {
  return Object.fromEntries(cameras.map((nom) => {
    if (!NOM.test(nom)) throw note(503);
    const cle = 'CAMERA_' + nom.toUpperCase() + '_RTSP';
    const adresse = coffre?.lire(cle) ?? env[cle];
    return [nom, origineAutorisee(env, cle, adresse, ['rtsp:', 'rtsps:'], coffre?.origineImportee?.(cle)) ? adresse : undefined];
  }).filter(([, adresse]) => adresse));
}

export function creerGo2rtcPortail({ env = process.env, coffre, cameras, journal } = {}) {
  if (env.GO2RTC_EMBARQUE !== '1') return null;
  const sources = sourcesRtspCameras({ env, coffre, cameras });
  if (!Object.keys(sources).length) return null;
  // Le binaire amont suit les réponses RTSP 301/302 et peut retransmettre les identifiants.
  // Ce chemin est réservé à la construction corrigée, sans repli sur le binaire amont.
  const processus = creerProcessusGo2rtc({ binaire: '/usr/local/bin/go2rtc-portail', sources,
    port: Number(env.GO2RTC_PORT_LOCAL ?? 1986), journal });
  return Object.assign(processus, { cameras: Object.keys(sources) });
}

function playlistLocale(texte, fichier, seance) {
  const [entete, ...lignes] = texte.trimEnd().split(/\r?\n/);
  if (entete !== '#EXTM3U') throw note(503);
  const principale = fichier === 'stream.m3u8';
  const reference = principale
    ? /^(hls\/playlist\.m3u8\?id=)([A-Za-z0-9]{1,16})()$/
    : /^(#EXT-X-MAP:URI="init\.mp4\?id=|segment\.m4s\?id=)([A-Za-z0-9]{1,16})("|&n=\d{1,9})$/;
  const directive = principale
    ? /^#EXT-X-STREAM-INF:BANDWIDTH=\d+(?:,CODECS="[A-Za-z0-9.,]+")?$/
    : /^(?:#EXT-X-(?:VERSION|TARGETDURATION|MEDIA-SEQUENCE):\d+|#EXTINF:\d+(?:\.\d+)?,)$/;
  let idAmont = principale ? null : seance.idAmont;
  const id = principale ? randomBytes(8).toString('hex') : seance.id;
  const propres = lignes.map((ligne) => {
    if (!ligne || directive.test(ligne)) return ligne;
    const lien = reference.exec(ligne);
    if (!lien || (idAmont && lien[2] !== idAmont)) throw note(503);
    idAmont ??= lien[2];
    return lien[1] + id + lien[3];
  });
  if (!idAmont) throw note(503);
  if (principale) Object.assign(seance, { id, idAmont });
  return [entete, ...propres, ''].join('\n');
}

export function creerRelaisEmbarque(processus, cameras, { spectateur, maintenant = Date.now } = {}) {
  if(typeof spectateur!=='function') throw note(503);
  const seances=new Map();
  let enCours=0;
  return async (nom, fichier, requete, res, repondreErreur) => {
    const type=Object.hasOwn(TYPES,fichier) && TYPES[fichier];
    if(!type || !cameras.includes(nom) || !NOM.test(nom)) return repondreErreur(res,404);
    const cle=spectateur(res);
    if(typeof cle!=='string'||!cle||cle.length>128) return repondreErreur(res,403);
    const t=maintenant();
    for(const [k,v] of seances) if(t-v.dernier>20_000) seances.delete(k);
    let seance=seances.get(cle);
    if(!seance) {
      if(fichier!=='stream.m3u8') return repondreErreur(res,404);
      if(seances.size>=2) return repondreErreur(res,429);
      seance={nom,debut:t,dernier:t,fenetre:t,octets:0,id:null,idAmont:null};
      seances.set(cle,seance);
    }
    if(seance.nom!==nom || t-seance.debut>15*60_000 || enCours>=4) return repondreErreur(res,429);
    seance.dernier=t;
    if(t-seance.fenetre>=10_000){seance.fenetre=t;seance.octets=0;}
    const chemin=new URL('/api/'+fichier,processus.origine);
    if(fichier==='stream.m3u8') {
      chemin.searchParams.set('src',nom);
      chemin.searchParams.set('mp4','');
    } else {
      const id=requete.get('id'), n=requete.get('n');
      if(!/^[A-Za-z0-9]{1,16}$/.test(id??'') || id!==seance.id || n!==null&&!/^\d{1,9}$/.test(n))
        return repondreErreur(res,404);
      chemin.searchParams.set('id',seance.idAmont);
      if(n!==null) chemin.searchParams.set('n',n);
    }
    const controle=new AbortController();
    const arreter=()=>controle.abort();
    const retirerAnnulation=surFermetureReponse(res,arreter);
    enCours++;
    try {
      const r=await processus.demander(chemin.pathname+chemin.search,reunirSignaux([controle.signal,AbortSignal.timeout(3800)]));
      const mime=(r.headers.get('content-type')??'').split(';')[0].trim().toLowerCase();
      const texte=fichier.endsWith('.m3u8'), limite=texte?65536:TAILLE;
      if(r.status!==200 || !type.includes(mime) || Number(r.headers.get('content-length'))>limite) {
        await r.body?.cancel(); throw note(503);
      }
      const fragments=[];
      let taille=0;
      for await(const octets of r.body??[]) {
        taille+=octets.byteLength; seance.octets+=octets.byteLength;
        if(taille>limite || seance.octets>16*1024*1024) throw note(429);
        fragments.push(octets);
      }
      let corps=Buffer.concat(fragments,taille);
      if(texte) {
        corps=Buffer.from(playlistLocale(corps.toString('utf8'), fichier, seance));
      }
      if(!res.destroyed&&!res.req?.socket?.destroyed) {
        if (spectateur(res) !== cle) return repondreErreur(res, 401);
        res.writeHead(200,{'Content-Type':type[0],'Content-Length':corps.length,'Cache-Control':'private, no-store','X-Content-Type-Options':'nosniff'});
        res.end(corps);
      }
    } catch(e) {
      if(!res.destroyed&&!res.req?.socket?.destroyed) repondreErreur(res,e?.statut===429?429:503);
    } finally {
      enCours--; arreter(); retirerAnnulation();
    }
  };
}
