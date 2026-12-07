// Point d’entrée du conteneur proxy. Seul ce processus ouvre la socket du moteur.
import { reunirSignaux } from './sources/annulation.js';
import { statSync } from 'node:fs';
import { chmod, lstat, unlink } from 'node:fs/promises';
import { createServer, request } from 'node:http';
import { connect } from 'node:net';
import { fileURLToPath } from 'node:url';
import { creerJournalDemarrage } from './journal-technique.js';
import paquet from '../package.json' with { type: 'json' };

export const ENTETE_PROXY_DOCKER = 'x-iportail-docker-proxy';
const LIMITE = 1024 * 1024;
const ACTIFS_MAX = 24;
const NOM = /^[\w.-]{1,128}$/;
const PORT = /^\d{1,5}\/(?:tcp|udp|sctp)$/;
const champs = (valeur, noms) => Object.fromEntries(noms.flatMap(nom => {
  const v = valeur?.[nom];
  return typeof v === 'string' && v.length <= 254 || Number.isFinite(v) || typeof v === 'boolean' ? [[nom, v]] : [];
}));
const tableau = (v, max) => Array.isArray(v) ? v.slice(0, max) : [];
const textes = (v, max) => tableau(v, max).filter(x => typeof x === 'string' && x.length <= 254);
const cles = (v, motif, max) => Object.keys(v ?? {}).filter(x => motif.test(x)).slice(0, max);
const sansValeurs = (v, motif, max) => Object.fromEntries(cles(v, motif, max).map(nom => [nom, {}]));

function inspection(v) {
  return {
    ...champs(v, ['Id', 'Name', 'Image', 'RestartCount']),
    State: { ...champs(v?.State, ['Status', 'StartedAt']), Health: v?.State?.Health && champs(v.State.Health, ['Status']) },
    Config: { ...champs(v?.Config, ['Image']), ExposedPorts: sansValeurs(v?.Config?.ExposedPorts, PORT, 64) },
    HostConfig: { ...champs(v?.HostConfig, ['Memory', 'NanoCpus', 'CpuQuota', 'CpuPeriod']),
      RestartPolicy: champs(v?.HostConfig?.RestartPolicy, ['Name']) },
    NetworkSettings: { Ports: sansValeurs(v?.NetworkSettings?.Ports, PORT, 64), Networks: sansValeurs(v?.NetworkSettings?.Networks, NOM, 32) },
    Mounts: tableau(v?.Mounts, 64).map(m => ({ ...champs(m, ['Type', 'RW']),
      Destination: typeof m?.Destination === 'string' ? m.Destination.split('/').filter(Boolean).at(-1)?.slice(0, 128) : undefined })),
  };
}
function cpu(v) {
  return { ...champs(v, ['system_cpu_usage', 'online_cpus']), cpu_usage: champs(v?.cpu_usage, ['total_usage']),
    ...(!v?.online_cpus && Array.isArray(v?.cpu_usage?.percpu_usage) ? { online_cpus: v.cpu_usage.percpu_usage.length } : {}) };
}
function statistiques(v) {
  return { ...champs(v, ['read']), cpu_stats: cpu(v?.cpu_stats), precpu_stats: cpu(v?.precpu_stats),
    memory_stats: { ...champs(v?.memory_stats, ['usage', 'limit']), stats: champs(v?.memory_stats?.stats, ['inactive_file', 'total_inactive_file', 'cache']) },
    networks: Object.fromEntries(cles(v?.networks, NOM, 64).map(nom => [nom, champs(v.networks[nom], ['rx_bytes', 'tx_bytes'])])),
  };
}
function projection(chemin) {
  if (chemin === '/containers/json?all=true') return v => tableau(v, 100).map(ligne => ({
    ...champs(ligne, ['Id', 'State', 'Status', 'Created', 'ImageID']), Names: textes(ligne?.Names, 16), Config: champs(ligne?.Config, ['Image']),
  }));
  if (chemin === '/images/json') return v => tableau(v, 2000).map(image => ({ ...champs(image, ['Id', 'Created']), RepoTags: textes(image?.RepoTags, 64) }));
  if (/^\/containers\/[A-Za-z0-9][A-Za-z0-9_.-]{0,62}\/json$/.test(chemin)) return inspection;
  if (/^\/containers\/[A-Za-z0-9][A-Za-z0-9_.-]{0,127}\/stats\?stream=false&one-shot=true$/.test(chemin)) return statistiques;
  return null;
}

export function projeterLectureDocker(chemin, brut) {
  const projeter = projection(chemin);
  const liste = chemin === '/containers/json?all=true' || chemin === '/images/json';
  if (!projeter || (liste ? !Array.isArray(brut) : !brut || typeof brut !== 'object' || Array.isArray(brut))) {
    throw new Error('Données Docker invalides');
  }
  return projeter(brut);
}

function lireMoteur(socketPath, chemin, signal) {
  return new Promise((resolve, reject) => {
    const req = request({ socketPath, path: chemin, method: 'GET', agent: false, signal, headers: { Accept: 'application/json' } }, async res => {
      if (res.statusCode !== 200 || res.headers['content-type']?.split(';', 1)[0].trim() !== 'application/json' ||
          Number(res.headers['content-length']) > LIMITE) {
        res.destroy(); reject(Object.assign(new Error('Réponse Docker refusée'), { introuvable: res.statusCode === 404 })); return;
      }
      try {
        let taille = 0;
        const morceaux = [];
        for await (const octets of res) {
          taille += octets.length;
          if (taille > LIMITE) throw new Error('Réponse Docker trop grande');
          morceaux.push(octets);
        }
        resolve(JSON.parse(Buffer.concat(morceaux, taille).toString('utf8')));
      } catch (e) { res.destroy(); reject(e); }
    });
    req.once('error', reject);
    req.end();
  });
}

export function creerProxyDocker({ socketMoteur }) {
  let actifs = 0;
  const serveur = createServer({ headersTimeout: 3000, requestTimeout: 5000, keepAliveTimeout: 1000, maxHeaderSize: 4096 }, async (req, res) => {
    function repondre(statut, donnees) {
      if (res.destroyed) return;
      res.writeHead(statut, { [ENTETE_PROXY_DOCKER]: '1', 'Content-Type': 'application/json', 'Cache-Control': 'no-store' });
      res.end(JSON.stringify(donnees));
    }
    if (req.method !== 'GET' || !projection(req.url) || req.headers['transfer-encoding'] || (req.headers['content-length'] ?? '0') !== '0') {
      return repondre(403, { erreur: 'Lecture Docker refusée' });
    }
    if (actifs >= ACTIFS_MAX) return repondre(503, { erreur: 'Proxy Docker occupé' });
    const controle = new AbortController();
    res.once('close', () => controle.abort());
    actifs++;
    try {
      const brut = await lireMoteur(socketMoteur, req.url, reunirSignaux([controle.signal, AbortSignal.timeout(3500)]));
      const donnees = projeterLectureDocker(req.url, brut);
      if (Buffer.byteLength(JSON.stringify(donnees)) > LIMITE) throw new Error('Réponse Docker trop grande');
      repondre(200, donnees);
    } catch (e) { repondre(e?.introuvable ? 404 : 503, { erreur: 'Lecture Docker indisponible' }); }
    finally { actifs--; }
  });
  serveur.maxConnections = 32;
  return serveur;
}

async function libererAncienneSocket(chemin) {
  const etat = await lstat(chemin).catch(e => { if (e.code !== 'ENOENT') throw e; });
  if (!etat) return;
  if (!etat.isSocket()) throw new Error('Point de montage du proxy invalide');
  const actif = await new Promise((resolve, reject) => {
    const socket = connect(chemin);
    socket.setTimeout(500, () => { socket.destroy(); reject(new Error('Socket indisponible')); });
    socket.once('connect', () => { socket.destroy(); resolve(true); });
    socket.once('error', e => { if (e.code === 'ECONNREFUSED') resolve(false); else reject(e); });
  });
  if (actif) throw new Error('Socket déjà utilisée');
  await unlink(chemin);
}

// Même journal technique que le portail : événement catalogué, avec l'action à vérifier.
const signalerIndisponible = () => creerJournalDemarrage({ ...process.env, ROLE: 'prive' }, undefined, { version: paquet.version })
  .evenement('docker_proxy_indisponible');

// Démarrage sans DOCKER_SOCKET_GID : lancé en root avec les seules capacités SETUID et SETGID, le proxy lit le groupe de la
// socket du moteur puis passe définitivement en 1000:1000 avec ce seul groupe supplémentaire, avant d’ouvrir quoi que ce soit.
// Après le changement d’utilisateur, le noyau retire toutes les capacités : le retour en root est vérifié impossible.
// Lancé directement en 1000 (ancienne configuration avec group_add), il garde ses droits tels quels.
export const UTILISATEUR_PROXY = 1000;
export function abandonnerPrivileges(socketMoteur, processus = process, lire = statSync) {
  if (processus.getuid() !== 0) return null;
  const infos = lire(socketMoteur);
  if (!infos.isSocket()) throw new Error('Socket du moteur absente');
  const groupe = infos.gid;
  processus.setgroups([groupe]);
  processus.setgid(UTILISATEUR_PROXY);
  processus.setuid(UTILISATEUR_PROXY);
  let retour = false;
  try { processus.setuid(0); retour = true; } catch { /* attendu : plus aucune capacité */ }
  if (retour || processus.getuid() !== UTILISATEUR_PROXY || processus.geteuid() !== UTILISATEUR_PROXY
    || processus.getgid() !== UTILISATEUR_PROXY || processus.getegid() !== UTILISATEUR_PROXY
    || processus.getgroups().some((g) => g !== groupe && g !== UTILISATEUR_PROXY)) {
    throw new Error('Abandon des privilèges incomplet');
  }
  return groupe;
}

async function demarrerProxy() {
  const chemin = '/docker-lecture/proxy.sock';
  try {
    abandonnerPrivileges('/docker-moteur/docker.sock');
    await libererAncienneSocket(chemin);
    const serveur = creerProxyDocker({ socketMoteur: '/docker-moteur/docker.sock' });
    process.umask(0o007);
    serveur.once('error', () => { signalerIndisponible(); process.exit(1); });
    serveur.listen(chemin, () => { void chmod(chemin, 0o660).catch(() => serveur.close(() => process.exit(1))); });
    for (const signal of ['SIGINT', 'SIGTERM']) process.on(signal, () => serveur.close());
  } catch { signalerIndisponible(); process.exitCode = 1; }
}

if (process.argv[1] === fileURLToPath(import.meta.url)) void demarrerProxy();
