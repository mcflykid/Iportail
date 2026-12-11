import { FAMILLES } from '../../../web/public/services-modele.js';
import { CADENCES } from '../../../web/public/cadences-sources.js';
import { cacheSource } from '../../sources/commun.js';
import { lstat, realpath } from 'node:fs/promises';
import { createHash } from 'node:crypto';
import { isIP } from 'node:net';
import { request } from 'node:http';
import { isAbsolute, normalize } from 'node:path';
import { ENTETE_CONSTRUCTION_PROXY, ENTETE_PROXY_DOCKER, codeSortieConteneur, construction, projeterLectureDocker } from '../../docker-proxy.js';
import { LIMITE_JSON, lireCorps } from './http.js';
import { creerVerificateurImages } from './maj-images.js';

const NOM_DOCKER = /^[a-zA-Z0-9][a-zA-Z0-9_.-]{0,127}$/;
const LISTE = '/containers/json?all=true';
const IMAGES = '/images/json';
const NOM_CONTENEUR = /^[A-Za-z0-9][A-Za-z0-9_.-]{0,62}$/;
const DETAIL = /^\/containers\/[A-Za-z0-9][A-Za-z0-9_.-]{0,62}\/json$/;
const STATS = /^\/containers\/[a-zA-Z0-9][a-zA-Z0-9_.-]{0,127}\/stats\?stream=false&one-shot=true$/;
const ETATS = new Set(['created', 'restarting', 'running', 'removing', 'paused', 'exited', 'dead']);
const DEBITS_VIDES = { rx: null, tx: null };
const CUMULS_VIDES = { rxTotal: null, txTotal: null };
const METRIQUES_VIDES = { cpu: null, memoire: null, limiteMemoire: null, ...DEBITS_VIDES, ...CUMULS_VIDES };
const NOMBRE_MAX = 100;
const PARALLELISME = 8;
const SOCKETS_DAEMON = new Set(['/var/run/docker.sock', '/run/docker.sock', '/private/var/run/docker.sock']);
const CADENCE_SONDE = 60_000;
const NOM_COURT = /^[\p{L}\p{N}][\p{L}\p{N}\p{M} '’()+-]{0,39}$/u;
const ETIQUETTE_SERVICE = 'org.iportail.service.';

function projeterSuggestionsDocker(lignes) {
  if (!Array.isArray(lignes)) throw new Error('Données Docker invalides');
  const suggestions = new Map(), doublons = new Set();
  for (const ligne of lignes.slice(0, NOMBRE_MAX)) {
    const labels = ligne?.Labels;
    if (!labels || typeof labels !== 'object' || Array.isArray(labels)) continue;
    const id = labels[ETIQUETTE_SERVICE + 'id'];
    const groupe = labels[ETIQUETTE_SERVICE + 'groupe'];
    const brut = labels[ETIQUETTE_SERVICE + 'nom'];
    if (typeof id !== 'string' || id !== id.trim() || !NOM_CONTENEUR.test(id) || nomConteneurDocker(ligne) !== id ||
        !FAMILLES.includes(groupe) || typeof brut !== 'string' || brut.length > 40 || brut !== brut.trim()) continue;
    const nom = brut.normalize('NFC');
    if (!NOM_COURT.test(nom) || /^(?:home-?assistant\d*|freshrss|anycubic-cloud-page(?:-next)?)$/i.test(id)) continue;
    if (suggestions.has(id)) doublons.add(id);
    suggestions.set(id, { id, groupe, nom });
  }
  return [...suggestions.values()].filter(({ id }) => !doublons.has(id)).sort((a, b) =>
    FAMILLES.indexOf(a.groupe) - FAMILLES.indexOf(b.groupe) || a.nom.localeCompare(b.nom, 'fr') || a.id.localeCompare(b.id));
}

function cheminProxyValide(socket) {
  return typeof socket === 'string' && isAbsolute(socket) && !SOCKETS_DAEMON.has(normalize(socket));
}

async function resoudreSocket(socketPath) {
  if (!cheminProxyValide(socketPath)) throw new Error('Socket de lecture Docker invalide');
  const socket = await realpath(socketPath);
  if (!cheminProxyValide(socket)) throw new Error('Socket du démon Docker refusé');
  return socket;
}

function requeteSocket(options, traiter) {
  options.signal.throwIfAborted();
  return new Promise((resolve, reject) => {
    const req = request({ ...options, agent: false },
      async (reponse) => {
        try {
          resolve(await traiter(reponse));
        } catch (erreur) {
          reponse.destroy();
          reject(erreur);
        }
      });
    req.on('error', reject);
    req.end();
  });
}

// Construction annoncée par le dernier proxy de lecture interrogé (null : pas encore lu, ou proxy partagé sans en-tête).
let constructionProxy = null;
// Vrai quand le proxy de lecture ne tourne pas sur la même image que le portail (en-tête absent : proxy antérieur au contrôle).
export const proxyDockerPerime = (attendue = construction()) => constructionProxy !== null && constructionProxy !== attendue;

function lireSocket(options, partage = false, projeter = projeterLectureDocker) {
  return requeteSocket({ ...options, headers: { accept: 'application/json' } }, async reponse => {
    const type = reponse.headers['content-type']?.split(';', 1)[0].trim().toLowerCase();
    if ((!partage && reponse.headers[ENTETE_PROXY_DOCKER] !== '1') || reponse.statusCode !== 200
        || type !== 'application/json' || Number(reponse.headers['content-length']) > LIMITE_JSON) {
      throw Object.assign(new Error('Réponse Docker refusée'), { statutHttp: reponse.statusCode });
    }
    if (!partage) constructionProxy = String(reponse.headers[ENTETE_CONSTRUCTION_PROXY] ?? 'ancienne').slice(0, 40);
    const donnees = JSON.parse(await lireCorps(reponse, LIMITE_JSON));
    return partage ? projeter(options.path, donnees) : donnees;
  });
}

async function demanderSocket(options) {
  return lireSocket({ ...options, socketPath: await resoudreSocket(options.socketPath) });
}

function sonderProxyPartage(socketPath) {
  // Docker ne définit cette route qu’en GET. Le POST fixe et sans corps ne peut modifier le moteur.
  return requeteSocket({ socketPath, path: LISTE, method: 'POST', signal: AbortSignal.timeout(3000),
    headers: { 'content-length': '0' } }, reponse => {
    reponse.destroy();
    return reponse.statusCode === 403 || reponse.statusCode === 405;
  });
}

export function creerProxyDockerPartage(socketPath, journal) {
  let controle, minuterie, incident;
  const indisponible = () => Object.assign(new Error('Proxy Docker partagé indisponible'), { statut: 503 });
  function signaler(message) {
    if (message === incident) return;
    incident = message;
    if (message) journal('[docker] ' + message);
  }
  async function verifier() {
    let socket, infos;
    try {
      socket = await resoudreSocket(socketPath);
      infos = await lstat(socket);
      if (!infos.isSocket()) throw indisponible();
    } catch {
      controle = undefined;
      signaler('Proxy Docker partagé écarté. Vérifiez le montage de la socket du proxy dans DOCKER_SOCKET.');
      throw indisponible();
    }
    const identite = `${socket}:${infos.dev}:${infos.ino}:${infos.ctimeMs}`;
    if (controle?.identite !== identite || (!controle.enCours && performance.now() >= controle.expiration)) {
      const essai = { identite, enCours: true };
      controle = essai;
      essai.resultat = sonderProxyPartage(socket).catch(() => false).then(accepte => {
        essai.expiration = performance.now() + CADENCE_SONDE;
        essai.enCours = false;
        if (controle === essai) signaler(accepte ? null : 'Proxy Docker partagé écarté. La sonde doit recevoir un refus d’écriture (403 ou 405).');
        return accepte;
      });
    }
    const essai = controle;
    if (!await essai.resultat || controle !== essai) throw indisponible();
    return { socket, essai };
  }
  function controler() {
    // Fermer l’accès avant de résoudre la socket pour que les lectures concurrentes attendent la sonde.
    if (controle && !controle.enCours) controle.expiration = -Infinity;
    return verifier().catch(() => {});
  }
  return {
    verifier,
    async appeler(options) {
      const { socket } = await verifier();
      return lireSocket({ ...options, socketPath: socket }, true);
    },
    async lireSuggestions() {
      const { socket, essai } = await verifier();
      const valide = () => controle === essai && performance.now() < essai.expiration;
      if (!valide()) throw indisponible();
      essai.suggestions ??= cacheSource(() => lireSocket({
        socketPath: socket, path: LISTE, method: 'GET', signal: AbortSignal.timeout(4000),
      }, true, (_, lignes) => projeterSuggestionsDocker(lignes)), null, { duree: CADENCES.docker, enFond: false });
      const suggestions = await essai.suggestions();
      if (!valide()) throw indisponible();
      return suggestions;
    },
    demarrer() {
      minuterie ??= setInterval(controler, CADENCE_SONDE).unref();
      return controler();
    },
    arreter() { clearInterval(minuterie); minuterie = undefined; },
  };
}

export function creerClientDocker(socketPath, appeler = demanderSocket, { images = false, detail = false } = {}) {
  return async (path, signal = AbortSignal.timeout(4000)) => {
    if (typeof path !== 'string' || (path !== LISTE && !STATS.test(path) && !(images && path === IMAGES) && !(detail && DETAIL.test(path)))) throw new Error('Route Docker refusée');
    if (!cheminProxyValide(socketPath)) {
      throw new Error('Socket de lecture Docker invalide');
    }
    signal.throwIfAborted();
    return appeler({ socketPath, path, method: 'GET', signal });
  };
}

function compteur(valeur) {
  return Number.isFinite(valeur) && valeur >= 0 ? valeur : null;
}

function point(stats) {
  const cpu = compteur(stats?.cpu_usage?.total_usage);
  const systeme = compteur(stats?.system_cpu_usage);
  return cpu === null || !systeme ? null : { cpu, systeme };
}

function pourcentageCpu(actuel, precedent, coeurs) {
  if (!actuel || !precedent || !coeurs || actuel.systeme <= precedent.systeme || actuel.cpu < precedent.cpu) return null;
  const valeur = (actuel.cpu - precedent.cpu) / (actuel.systeme - precedent.systeme) * coeurs * 100;
  return Number.isFinite(valeur) ? Math.round(valeur * 10) / 10 : null;
}

function pointReseau(stats) {
  const reseaux = stats?.networks;
  if (!reseaux || typeof reseaux !== 'object' || Array.isArray(reseaux)) return null;
  const interfaces = new Map();
  for (const [nom, mesures] of Object.entries(reseaux)) {
    const rx = compteur(mesures?.rx_bytes);
    const tx = compteur(mesures?.tx_bytes);
    if (rx === null || tx === null) return null;
    interfaces.set(nom, { rx, tx });
  }
  if (!interfaces.size) return null;
  return { interfaces, dateDocker: Date.parse(stats.read), reception: performance.now() };
}

function debitsReseau(actuel, precedent) {
  if (!actuel || !precedent || actuel.interfaces.size !== precedent.interfaces.size) return DEBITS_VIDES;
  const intervalle = Number.isFinite(actuel.dateDocker) && Number.isFinite(precedent.dateDocker)
    ? actuel.dateDocker - precedent.dateDocker : actuel.reception - precedent.reception;
  if (intervalle <= 0) return DEBITS_VIDES;

  let rx = 0;
  let tx = 0;
  for (const [nom, mesures] of actuel.interfaces) {
    const avant = precedent.interfaces.get(nom);
    // Un compteur remis à zéro sur une interface peut être masqué par la hausse d’une autre.
    if (!avant || mesures.rx < avant.rx || mesures.tx < avant.tx) return DEBITS_VIDES;
    rx += mesures.rx - avant.rx;
    tx += mesures.tx - avant.tx;
  }
  const secondes = intervalle / 1000;
  return { rx: compteur(rx / secondes), tx: compteur(tx / secondes) };
}

function cumulsReseau(point) {
  if (!point) return CUMULS_VIDES;
  let rxTotal = 0;
  let txTotal = 0;
  for (const { rx, tx } of point.interfaces.values()) {
    rxTotal += rx;
    txTotal += tx;
  }
  return {
    rxTotal: Number.isSafeInteger(rxTotal) ? rxTotal : null,
    txTotal: Number.isSafeInteger(txTotal) ? txTotal : null,
  };
}

function relever(stats, ancienPoint) {
  const actuel = point(stats?.cpu_stats);
  const precedent = point(stats?.precpu_stats) ?? ancienPoint?.cpu;
  const reseau = pointReseau(stats);
  const coeurs = compteur(stats?.cpu_stats?.online_cpus) || stats?.cpu_stats?.cpu_usage?.percpu_usage?.length;
  const ram = stats?.memory_stats;
  const usage = compteur(ram?.usage);
  const inactif = compteur(ram?.stats?.total_inactive_file) ?? compteur(ram?.stats?.inactive_file)
    ?? compteur(ram?.stats?.cache) ?? 0;
  return {
    point: { cpu: actuel, reseau },
    mesures: {
      cpu: pourcentageCpu(actuel, precedent, coeurs),
      memoire: usage === null ? null : Math.max(0, usage - inactif),
      limiteMemoire: compteur(ram?.limit) || null,
      ...debitsReseau(reseau, ancienPoint?.reseau),
      ...cumulsReseau(reseau),
    },
  };
}

function nomConteneurDocker(ligne) {
  return Array.isArray(ligne?.Names) && ligne.Names.slice(0, 16)
    .map((valeur) => typeof valeur === 'string' ? valeur.replace(/^\//, '') : '')
    .find((valeur) => NOM_DOCKER.test(valeur));
}
function conteneur(ligne) {
  const nom = nomConteneurDocker(ligne);
  if (!nom) return null;
  const etat = ETATS.has(ligne.State) ? ligne.State : 'inconnu';
  const sante = typeof ligne.Status === 'string'
    ? ligne.Status.match(/\((healthy|unhealthy|health: starting)\)$/)?.[1] ?? 'aucune' : 'aucune';
  return {
    identifiant: typeof ligne.Id === 'string' && NOM_DOCKER.test(ligne.Id) ? ligne.Id : nom,
    nom, etat, sante: sante === 'health: starting' ? 'starting' : sante,
  };
}

// Noms et états seulement, depuis la liste déjà en cache : sert à la découverte, sans appel de plus au proxy.
export const nomsEtatsDocker = (lignes) => (Array.isArray(lignes) ? lignes : []).map(conteneur).filter(Boolean)
  .slice(0, NOMBRE_MAX).map(({ nom, etat }) => ({ nom, etat }));

export function creerListeDocker(socketPath, appeler) {
  if (!socketPath) return null;
  const lire = creerClientDocker(socketPath, appeler);
  // Cache d'instantané : bloquant, pour qu'une liste et ses statistiques viennent de la même collecte.
  // Le widget, lui, est servi par le cache stale-while-revalidate de `memoriser`.
  return cacheSource(() => lire(LISTE), null, { duree: CADENCES.docker, enFond: false });
}

export function creerConteneurs(socketPath, appeler, lireListe) {
  if (!socketPath) return null;
  const lire = creerClientDocker(socketPath, appeler);
  let points = new Map();
  return async () => {
    const signal = AbortSignal.timeout(4000);
    const lignes = await (lireListe ? lireListe() : lire(LISTE, signal));
    if (!Array.isArray(lignes)) throw new Error('Liste Docker invalide');
    const elements = lignes.map(conteneur).filter(Boolean).sort((a, b) => a.nom.localeCompare(b.nom)).slice(0, NOMBRE_MAX);
    const nouveauxPoints = new Map();
    const resultat = [];
    // Par lots pour borner la pression sur le proxy, avec une seule échéance pour toute la collecte.
    for (let i = 0; i < elements.length; i += PARALLELISME) {
      const lot = await Promise.all(elements.slice(i, i + PARALLELISME).map(async ({ identifiant, nom, etat, sante }) => {
        let mesures = METRIQUES_VIDES;
        if (etat === 'running' && !signal.aborted) {
          try {
            const stats = await lire('/containers/' + nom + '/stats?stream=false&one-shot=true', signal);
            const releve = relever(stats, points.get(identifiant));
            nouveauxPoints.set(identifiant, releve.point);
            mesures = releve.mesures;
          } catch {
            // Un conteneur peut disparaître ou s'arrêter entre la liste et les mesures.
          }
        }
        return { nom, etat, sante, ...mesures };
      }));
      resultat.push(...lot);
    }
    points = nouveauxPoints;
    return { elements: resultat, ...(proxyDockerPerime() ? { proxyPerime: true } : {}) };
  };
}


const ID_IMAGE = /^sha256:[a-f0-9]{64}$/;
const ETIQUETTE_IMAGE = /^[A-Za-z0-9][A-Za-z0-9._:\/@-]{0,253}$/;

function empreinte(lignes) {
  return Number.parseInt(createHash('sha256').update(JSON.stringify(lignes)).digest('hex').slice(0, 13), 16);
}

function empreinteListeImages(lignes) {
  if (!Array.isArray(lignes) || lignes.length > 2000) return null;
  const resume = [];
  for (const ligne of lignes) {
    if (typeof ligne?.Id !== 'string' || !ID_IMAGE.test(ligne.Id)) return null;
    const tags = Array.isArray(ligne.RepoTags) && ligne.RepoTags.length <= 64
      ? ligne.RepoTags.filter((tag) => typeof tag === 'string' && ETIQUETTE_IMAGE.test(tag)).sort() : [];
    resume.push(JSON.stringify([ligne.Id, tags]));
  }
  return empreinte(resume.sort());
}

// Pour le cycle privé : pas de statistiques par conteneur, pas d’inspection ni de donnée brute exposée.
export function creerInventaireSupervision(socketPath, appeler) {
  if (!socketPath) return null;
  const lire = creerClientDocker(socketPath, appeler, { images: true });
  return async ({ images = false } = {}) => {
    const signal = AbortSignal.timeout(4000);
    const [liste, inventaireImages] = await Promise.all([
      lire(LISTE, signal), images ? lire(IMAGES, signal).catch(() => null) : null,
    ]);
    if (!Array.isArray(liste) || liste.length > NOMBRE_MAX) throw new Error('Inventaire Docker indisponible');
    const lignes = liste.map((brut) => ({ brut, etat: conteneur(brut) })).filter((ligne) => ligne.etat);
    const conteneurs = lignes.flatMap(({ etat: { nom, etat, sante } }) =>
      /(?:^|[^0-9])\d{1,3}(?:\.\d{1,3}){3}(?![0-9])/.test(nom) ? [] : [{ nom, etat, sante }]);
    const marqueurs = lignes.map(({ brut, etat }) => JSON.stringify([
      etat.nom, etat.identifiant, ID_IMAGE.test(brut.ImageID ?? '') ? brut.ImageID : null, etat.etat,
    ])).sort();
    let maintenanceInventaire;
    if (images && Array.isArray(inventaireImages) && inventaireImages.length <= 2000) {
      const etiquetteParId = new Map(inventaireImages.filter((image) => ID_IMAGE.test(image?.Id ?? ''))
        .map((image) => [image.Id, (Array.isArray(image.RepoTags) ? image.RepoTags : [])
          .map(imageLisible).find(Boolean) ?? null]));
      maintenanceInventaire = lignes.flatMap(({ brut, etat }) => {
        const nom = etat.nom;
        if (/(?:^|[^0-9])\d{1,3}(?:\.\d{1,3}){3}(?![0-9])/.test(nom)) return [];
        const image = etiquetteParId.get(brut.ImageID) ?? imageLisible(brut.Config?.Image);
        const tag = image?.includes(':') ? image.split(':').at(-1) : null;
        const version = tag && /^v?(?:0|[1-9]\d{0,4})\.(?:0|[1-9]\d{0,4})\.(?:0|[1-9]\d{0,4})(?:[-+][A-Za-z0-9.-]{1,24})?$/.test(tag) ? tag : null;
        return [{ nom, etat: etat.etat, image, version,
          empreinteImage: ID_IMAGE.test(brut.ImageID ?? '') ? createHash('sha256').update(brut.ImageID).digest('hex').slice(0, 16) : null,
          empreinteConteneur: typeof brut.Id === 'string' && NOM_DOCKER.test(brut.Id)
            ? createHash('sha256').update(brut.Id).digest('hex').slice(0, 16) : null }];
      });
    }
    return { conteneurs, empreinteConteneurs: empreinte(marqueurs), empreinteImages: empreinteListeImages(inventaireImages),
      ...(maintenanceInventaire && { maintenanceInventaire }) };
  };
}

const SANTES = { healthy: 'sain', starting: 'en-demarrage', unhealthy: 'defaillant' };
const POLITIQUES = new Set(['no', 'always', 'unless-stopped', 'on-failure']);
const TYPES_MONTAGE = new Set(['bind', 'volume', 'tmpfs', 'npipe', 'cluster', 'image']);
const entierPositif = (v) => Number.isSafeInteger(v) && v > 0 ? v : null;
const compteurEntier = (v) => Number.isSafeInteger(v) && v >= 0 ? v : null;
const erreurDetail = (statut) => Object.assign(new Error(statut === 404 ? 'Conteneur introuvable' : 'Détail Docker indisponible'), { statut });
const libelle = (v) => typeof v === 'string' && /^[A-Za-z0-9_.-]{1,128}$/.test(v) &&
  !isIP(v) && !/\b\d{1,3}(?:\.\d{1,3}){3}\b/.test(v) ? v.slice(0, 60) : null;

export function nomConteneurDetailValide(nom) {
  return typeof nom === 'string' && NOM_CONTENEUR.test(nom) && libelle(nom) !== null;
}

function secondesDepuis(valeur, maintenant) {
  const date = typeof valeur === 'string' ? Date.parse(valeur) : entierPositif(valeur) === null ? NaN : valeur * 1000;
  return Number.isFinite(date) && date > 0 && date <= maintenant ? Math.floor((maintenant - date) / 1000) : null;
}
function santeInspectee(brut) {
  if (brut == null) return 'aucune';
  return Object.hasOwn(SANTES, brut.Status) ? SANTES[brut.Status] : 'inconnu';
}
function imageLisible(reference) {
  if (typeof reference !== 'string' || !ETIQUETTE_IMAGE.test(reference) || ID_IMAGE.test(reference)) return null;
  // Aucun hôte de registre, digest ou identifiant d’image dans la projection.
  const etiquette = reference.split('@', 1)[0].split('/').at(-1);
  if (!/^[A-Za-z0-9][A-Za-z0-9._-]*(?::[A-Za-z0-9_][A-Za-z0-9._-]*)?$/.test(etiquette) ||
      /\b\d{1,3}(?:\.\d{1,3}){3}\b/.test(etiquette)) return null;
  return etiquette.slice(0, 60);
}

function projectionDetail(nom, brut, images, date) {
  const hote = brut.HostConfig ?? {};
  const codeSortie = codeSortieConteneur(brut.State);
  const nano = entierPositif(hote.NanoCpus);
  const quota = entierPositif(hote.CpuQuota), periode = entierPositif(hote.CpuPeriod);
  const ports = [...new Set([...Object.keys(brut.Config?.ExposedPorts ?? {}), ...Object.keys(brut.NetworkSettings?.Ports ?? {})])].flatMap((cle) => {
    const m = /^(\d{1,5})\/(tcp|udp|sctp)$/.exec(cle);
    const port = m && Number(m[1]);
    return port >= 1 && port <= 65535 ? [{ conteneur: port, protocole: m[2] }] : [];
  }).sort((a, b) => a.conteneur - b.conteneur || a.protocole.localeCompare(b.protocole)).slice(0, 64);
  const montages = (Array.isArray(brut.Mounts) ? brut.Mounts : []).slice(0, 64).flatMap((m) => {
    const destination = typeof m?.Destination === 'string' ? libelle(m.Destination.split('/').filter(Boolean).at(-1)) : null;
    return destination && TYPES_MONTAGE.has(m.Type) && typeof m.RW === 'boolean'
      ? [{ type: m.Type, destination, lectureSeule: !m.RW }] : [];
  });
  const metaImage = Array.isArray(images) && ID_IMAGE.test(brut.Image ?? '') ? images.find((i) => i?.Id === brut.Image) : null;
  return {
    demo: false, nom, etat: ETATS.has(brut.State?.Status) ? brut.State.Status : 'inconnu',
    sante: santeInspectee(brut.State?.Health), demarre: secondesDepuis(brut.State?.StartedAt, date),
    ...(codeSortie !== undefined && { codeSortie }),
    redemarrages: compteurEntier(brut.RestartCount), image: imageLisible(brut.Config?.Image),
    imageAge: secondesDepuis(metaImage?.Created, date), ports,
    limites: { memoire: entierPositif(hote.Memory), cpu: nano !== null ? nano / 1e9 : quota && periode ? quota / periode : null },
    reseaux: Object.keys(brut.NetworkSettings?.Networks ?? {}).map(libelle).filter(Boolean).slice(0, 32),
    montages, politiqueRedemarrage: POLITIQUES.has(hote.RestartPolicy?.Name) ? hote.RestartPolicy.Name : null,
  };
}

const DEMO_DETAIL = {
  demo: true, nom: 'bibliotheque-demo', etat: 'running', sante: 'sain', demarre: 43_200,
  redemarrages: 0, image: 'bibliotheque:stable', imageAge: 172_800, ports: [{ conteneur: 8080, protocole: 'tcp' }],
  limites: { memoire: 536_870_912, cpu: 1 }, reseaux: ['medias-demo'],
  montages: [{ type: 'volume', destination: 'bibliotheque', lectureSeule: true }], politiqueRedemarrage: 'unless-stopped',
};
const DEMO_RESUME = [
  { nom: 'indexeur-demo', etat: 'running', sante: 'defaillant', redemarrages: 4, age: 3600 },
  { nom: 'sauvegarde-demo', etat: 'exited', sante: 'aucune', redemarrages: 0, age: 86_400 },
  { nom: DEMO_DETAIL.nom, etat: DEMO_DETAIL.etat, sante: DEMO_DETAIL.sante, redemarrages: 0, age: 43_200 },
];
const urgence = (d) => d.sante === 'defaillant' ? 0 : ['exited', 'dead', 'restarting'].includes(d.etat) ? 1
  : d.redemarrages >= 3 ? 2 : d.etat !== 'running' || d.sante === 'inconnu' ? 3 : 4;

// `maj` n’apparaît qu’une fois l’image vérifiée (jamais en démonstration ni pendant la première vérification) ;
// `majMotif` explique un état « inconnu » (code de MOTIFS_MAJ).
function majOptionnel(majImages, entree, etat) {
  if (!etat) return {};
  const motif = etat === 'inconnu' ? majImages.motif(entree) : null;
  return motif ? { maj: etat, majMotif: motif } : { maj: etat };
}

// Entrée de la vérification des mises à jour : référence de l’image du conteneur et empreintes de l’image locale.
function entreeMaj(brut, images) {
  const reference = brut?.Config?.Image;
  if (typeof reference !== 'string') return null;
  // Liste des images illisible (proxy Docker amont sans accès aux images, par exemple) : `null`, distinct d’une image sans empreinte.
  if (!Array.isArray(images)) return { reference, repoDigests: null };
  // Aucune image ne porte le champ RepoDigests : le proxy de lecture est antérieur à #741 et le retire.
  if (images.length && !images.some((i) => Object.hasOwn(i ?? {}, 'RepoDigests'))) return { reference, repoDigests: null, liste: 'sans-empreintes' };
  const meta = ID_IMAGE.test(brut?.Image ?? '') ? images.find((i) => i?.Id === brut.Image) : null;
  return { reference, repoDigests: Array.isArray(meta?.RepoDigests) ? meta.RepoDigests : [] };
}

export function creerFichesConteneurs(socketPath, appeler, maintenant = Date.now, lireListe, { journal = () => {}, majImages = creerVerificateurImages({ journal }) } = {}) {
  const lire = socketPath ? creerClientDocker(socketPath, appeler, { images: true, detail: true }) : null;
  const inspections = new Map();
  let proxySignale = false;
  const imagesCourantes = lire && cacheSource(() => lire(IMAGES), null, { duree: CADENCES.dockerImages, horloge: maintenant, enFond: false });
  async function lister(signal) {
    const brut = await (lireListe ? lireListe() : lire(LISTE, signal));
    if (!Array.isArray(brut) || brut.length > NOMBRE_MAX) throw erreurDetail(503);
    const candidats = new Map(brut.flatMap((ligne) => {
      const c = conteneur(ligne);
      return c && nomConteneurDetailValide(c.nom) ? [[c.nom, { ...c, age: ligne.Created }]] : [];
    }));
    for (const [nom, entree] of inspections) if (candidats.get(nom)?.identifiant !== entree.identifiant) inspections.delete(nom);
    return [...candidats.values()];
  }
  function inspecter(c) {
    let entree = inspections.get(c.nom);
    if (entree?.identifiant !== c.identifiant) {
      const charger = async () => {
        const brut = await lire('/containers/' + c.nom + '/json');
        if (!brut?.State || brut.Name !== '/' + c.nom || (c.identifiant !== c.nom && brut.Id !== c.identifiant)) throw erreurDetail(404);
        return brut;
      };
      entree = { identifiant: c.identifiant, lire: cacheSource(charger, null, {
        duree: CADENCES.dockerInspection, horloge: maintenant, enFond: false, erreurPublique: (erreur) => erreur,
      }) };
      inspections.set(c.nom, entree);
    }
    return entree.lire();
  }
  async function detail(nom) {
    if (!nomConteneurDetailValide(nom)) throw erreurDetail(404);
    if (!lire) {
      const demo = DEMO_RESUME.find((d) => d.nom === nom);
      if (!demo) throw erreurDetail(404);
      return structuredClone({ ...DEMO_DETAIL, nom, etat: demo.etat, sante: demo.sante, redemarrages: demo.redemarrages,
        demarre: demo.etat === 'running' ? demo.age : null });
    }
    const signal = AbortSignal.timeout(4000);
    const liste = await lister(signal).catch(() => { throw erreurDetail(503); });
    const c = liste.find((element) => element.nom === nom);
    if (!c) throw erreurDetail(404);
    try {
      const [brut, images] = await Promise.all([inspecter(c), imagesCourantes().catch(() => null)]);
      const entree = entreeMaj(brut, images);
      return { ...projectionDetail(nom, brut, images, maintenant()), ...majOptionnel(majImages, entree, entree && majImages.etats([entree])[0]) };
    } catch (e) { throw erreurDetail(e?.statut === 404 || e?.statutHttp === 404 ? 404 : 503); }
  }
  async function resume() {
    if (!lire) return { demo: true, elements: structuredClone(DEMO_RESUME) };
    try {
      const signal = AbortSignal.timeout(4000);
      const candidats = await lister(signal);
      const elements = [];
      const date = maintenant();
      const images = await imagesCourantes().catch(() => null);
      for (let i = 0; i < candidats.length; i += PARALLELISME) {
        const lot = await Promise.all(candidats.slice(i, i + PARALLELISME).map(async (c) => {
          const brut = !signal.aborted ? await inspecter(c).catch(() => null) : null;
          return { nom: c.nom, etat: c.etat === 'inconnu' && ETATS.has(brut?.State?.Status) ? brut.State.Status : c.etat,
            sante: c.sante !== 'aucune' ? SANTES[c.sante] ?? 'inconnu' : santeInspectee(brut?.State?.Health),
            redemarrages: compteurEntier(brut?.RestartCount), age: secondesDepuis(c.age, date), entreeMaj: entreeMaj(brut, images) };
        }));
        elements.push(...lot);
      }
      // Les états de mise à jour viennent du cache : la vérification des registres se fait en arrière-plan.
      const etatsMaj = majImages.etats(elements.map((e) => e.entreeMaj).filter(Boolean));
      let k = 0;
      for (const e of elements) { Object.assign(e, majOptionnel(majImages, e.entreeMaj, e.entreeMaj && etatsMaj[k++])); delete e.entreeMaj; }
      elements.sort((a, b) => urgence(a) - urgence(b) || (b.redemarrages ?? 0) - (a.redemarrages ?? 0) || a.nom.localeCompare(b.nom));
      const perime = proxyDockerPerime();
      if (perime !== proxySignale) journal(perime ? '[docker] Proxy de lecture Docker sur une autre image que le portail : mettez son conteneur à jour avec la même image.'
        : '[docker] Proxy de lecture Docker à jour.');
      proxySignale = perime;
      return { demo: false, elements, ...(perime ? { proxyPerime: true } : {}) };
    } catch { throw erreurDetail(503); }
  }
  return { detail, resume };
}
