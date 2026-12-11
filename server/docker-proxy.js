// Proxy Docker en lecture : seul ce processus ouvre la socket du moteur, ou joint le proxy de socket amont
// (IPORTAIL_DOCKER_AMONT). Dans les deux cas, il ne laisse passer que sa propre liste de lectures.
import { reunirSignaux } from './sources/annulation.js';
import { chmod, lstat, unlink } from 'node:fs/promises';
import { createServer, request } from 'node:http';
import { connect, isIP } from 'node:net';
import { fileURLToPath } from 'node:url';
import { ecouterArret } from './arret-enfant.js';
import { creerJournalDemarrage } from './journal-technique.js';
import { epinglerDestination } from './prive/sources/destinations.js';
import paquet from '../package.json' with { type: 'json' };

export const ENTETE_PROXY_DOCKER = 'x-iportail-docker-proxy';
// Construction du code qui répond : révision de l’image si elle est connue, sinon version du paquet. Le portail compare
// avec la sienne pour signaler un conteneur de proxy resté sur une ancienne image (#741).
export const ENTETE_CONSTRUCTION_PROXY = 'x-iportail-construction';
export const construction = (env = process.env) => /^[0-9a-f]{12,40}$/.test(env.IPORTAIL_REVISION ?? '')
  ? env.IPORTAIL_REVISION.slice(0, 12) : paquet.version;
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

export function codeSortieConteneur(etat) {
  const code = etat?.ExitCode;
  return ['dead', 'exited', 'restarting'].includes(etat?.Status) && Number.isInteger(code) && code >= 0 && code <= 255 ? code : undefined;
}

function inspection(v) {
  return {
    ...champs(v, ['Id', 'Name', 'Image', 'RestartCount']),
    State: { ...champs(v?.State, ['Status', 'StartedAt']), ExitCode: codeSortieConteneur(v?.State), Health: v?.State?.Health && champs(v.State.Health, ['Status']) },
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
  if (chemin === '/images/json') return v => tableau(v, 2000).map(image => ({ ...champs(image, ['Id', 'Created']), RepoTags: textes(image?.RepoTags, 64),
    RepoDigests: textes(image?.RepoDigests, 64) }));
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

// Nom de service Docker : une seule étiquette DNS, sans point. Un nom de domaine public est donc refusé d’emblée.
const NOM_SERVICE = /^[a-z0-9](?:[a-z0-9_-]{0,61}[a-z0-9])?$/i;
const PORT_AMONT = 2375;

// Adresse du proxy de socket amont : « tcp://nom-de-service:port » ou « tcp://adresse-privée:port », rien d’autre
// (ni identifiant, ni chemin, ni paramètre). Les adresses résolues sont contrôlées à chaque connexion.
export function lireAmontDocker(valeur) {
  let url;
  try { url = new URL(String(valeur ?? '').trim()); } catch { return null; }
  const hote = url.hostname.replace(/^\[|\]$/g, '');
  if (url.protocol !== 'tcp:' || url.username || url.password || url.search || url.hash || !['', '/'].includes(url.pathname)
    || !(isIP(hote) || NOM_SERVICE.test(hote)) || url.port === '0') return null;
  return { url, hote, port: Number(url.port || PORT_AMONT) };
}

// Connexion à l’amont : résolution, contrôle de toutes les adresses (réseau privé seulement : ni boucle locale,
// ni lien local, ni adresse publique), puis connexion à l’adresse vérifiée, sans seconde résolution.
async function cibleAmont({ url, hote, port, resoudre, connecter = (adresse) => connect({ host: adresse, port }) }, signal) {
  const pin = await epinglerDestination(url, { signal, resoudre, localeSeulement: true });
  return { host: hote, port, createConnection: () => connecter(pin.address, port) };
}

async function lireMoteur({ socketMoteur, amont }, chemin, signal) {
  const cible = amont ? await cibleAmont(amont, signal) : { socketPath: socketMoteur, agent: false };
  return new Promise((resolve, reject) => {
    // Aucune redirection n’est suivie : seul un 200 en JSON est lu, dans la limite de taille.
    const req = request({ ...cible, path: chemin, method: 'GET', signal, headers: { Accept: 'application/json' } }, async res => {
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

// Sonde de l’amont : la route de liste n’existe qu’en GET dans Docker, ce POST sans corps ne modifie donc rien.
// Un proxy en lecture seule doit le refuser (403 ou 405). Résultat : 'refuse', 'permissif', 'interdit'
// (adresse hors réseau privé) ou 'injoignable'.
export async function sonderAmontDocker(amont, delai = 3000) {
  const signal = AbortSignal.timeout(delai);
  let cible;
  try { cible = await cibleAmont(amont, signal); } catch { return signal.aborted ? 'injoignable' : 'interdit'; }
  return new Promise((resolve) => {
    const req = request({ ...cible, path: '/containers/json?all=true', method: 'POST', signal, headers: { 'Content-Length': '0' } }, res => {
      res.destroy();
      resolve([403, 405].includes(res.statusCode) ? 'refuse' : 'permissif');
    });
    req.once('error', () => resolve('injoignable'));
    req.end();
  });
}

export function creerProxyDocker({ socketMoteur, amont }) {
  let actifs = 0;
  const serveur = createServer({ headersTimeout: 3000, requestTimeout: 5000, keepAliveTimeout: 1000, maxHeaderSize: 4096 }, async (req, res) => {
    function repondre(statut, donnees) {
      if (res.destroyed) return;
      res.writeHead(statut, { [ENTETE_PROXY_DOCKER]: '1', [ENTETE_CONSTRUCTION_PROXY]: construction(), 'Content-Type': 'application/json', 'Cache-Control': 'no-store' });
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
      const brut = await lireMoteur({ socketMoteur, amont }, req.url, reunirSignaux([controle.signal, AbortSignal.timeout(3500)]));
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
const evenementProxy = (id) => creerJournalDemarrage({ ...process.env, ROLE: 'prive' }, undefined, { version: paquet.version })
  .evenement(id);
const signalerIndisponible = () => evenementProxy('docker_proxy_indisponible');
// Résultat de la sonde de l’amont : aucun ne cite son adresse.
export const EVENEMENT_SONDE = { refuse: 'docker_amont_actif', permissif: 'docker_amont_permissif',
  interdit: 'docker_amont_refuse', injoignable: 'docker_amont_injoignable' };

// Chemins d’une installation existante où le proxy est un conteneur séparé (`command: node server/docker-proxy.js`) :
// ils ne doivent pas changer, car son compose ne transmet aucune variable. Le superviseur du conteneur unique,
// lui, désigne ses propres chemins par DOCKER_MOTEUR_SOCKET et DOCKER_PROXY_SOCKET, ou l’amont par DOCKER_AMONT.
export const SOCKET_MOTEUR_SEPARE = '/docker-moteur/docker.sock';
export const SOCKET_PROXY_SEPARE = '/docker-lecture/proxy.sock';

async function demarrerProxy(chemin = process.env.DOCKER_PROXY_SOCKET || SOCKET_PROXY_SEPARE,
  socketMoteur = process.env.DOCKER_MOTEUR_SOCKET || SOCKET_MOTEUR_SEPARE) {
  try {
    const amont = process.env.DOCKER_AMONT === undefined ? undefined : lireAmontDocker(process.env.DOCKER_AMONT);
    if (amont === null) throw new Error('Amont Docker invalide');
    await libererAncienneSocket(chemin);
    const serveur = creerProxyDocker(amont ? { amont } : { socketMoteur });
    process.umask(0o007);
    serveur.once('error', () => { signalerIndisponible(); process.exit(1); });
    serveur.listen(chemin, () => { void chmod(chemin, 0o660).catch(() => serveur.close(() => process.exit(1))); });
    ecouterArret(() => serveur.close());
    // Double filtre : l’amont doit lui aussi refuser les écritures. Sinon, un avertissement le signale.
    if (amont) evenementProxy(EVENEMENT_SONDE[await sonderAmontDocker(amont)]);
  } catch { signalerIndisponible(); process.exitCode = 1; }
}

if (process.argv[1] === fileURLToPath(import.meta.url)) void demarrerProxy();
