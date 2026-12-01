// Lectures bornées de Storage Manager. Les projections de supervision excluent les identifiants et les modèles.
import { createConnection, isIPv4 } from 'node:net';
import { nombre } from '../sources/commun.js';
import { lireMiseAJourDsm } from '../prive/sources/synology-sante.js';

export const MAX_BAIES_SYNOLOGY = 32;
export const baieSynologyValide = (numero) => Number.isInteger(numero) && numero > 0 && numero <= MAX_BAIES_SYNOLOGY;

const NORMAL = new Set(['normal', 'healthy', 'ready', 'active', 'online', 'passed']);
const DEFAUT = new Set(['degraded', 'crashed', 'critical', 'failing', 'failed', 'offline', 'faulty', 'abnormal',
  'not_initialized', 'notinit', 'missing', 'broken', 'warning', 'readonly', 'abnormal_partition', 'fail']);
const ABSENT = new Set(['empty', 'not_present', 'not_inserted']);
const EXTERNE = new Set(['usb', 'external', 'esata']);
const ENTRETIEN = new Set(['scrubbing', 'data_scrubbing', 'scrub', 'cleaning', 'repairing', 'resyncing', 'checking']);

function etat(brut) {
  const cle = typeof brut === 'string' ? brut.trim().toLowerCase().replace(/[ -]/g, '_') : nombre(brut);
  if (NORMAL.has(cle) || cle === 1 || cle === '1') return 0;
  if (DEFAUT.has(cle) || [4, 5, 6, 11, 12].includes(Number(cle))) return 1;
  if (ENTRETIEN.has(cle) || cle === 13 || cle === '13') return 0;
  return null;
}

function etatDisque(disque) {
  const disqueEtat = etat(disque.overview_status ?? disque.status);
  const smart = etatSmartSynology(disque);
  if (smart === 'erreur') return 1;
  return disqueEtat ?? (smart === 'ok' ? 0 : null);
}

export function etatSmartSynology(disque) {
  const statut = etat(disque.smart_status);
  if (statut === 1 || disque.exceed_bad_sector_thr === true || disque.below_remain_life_thr === true) return 'erreur';
  return statut === 0 ? 'ok' : null;
}

function lectureCourte(data, ...cles) {
  for (const cle of cles) {
    const liste = data?.[cle];
    if (Array.isArray(liste) && liste.length <= 32 && liste.every((x) => x && typeof x === 'object' && !Array.isArray(x))) return liste;
  }
  return null;
}

export function numeroBaieSynology(disque) {
  const index = nombre(disque.bay ?? disque.slot ?? disque.slot_index ?? disque.location?.slot);
  if (baieSynologyValide(index)) return index;
  for (const champ of [disque.name, disque.location, disque.id, disque.device]) {
    if (typeof champ !== 'string') continue;
    const m = /^(?:(?:drive|disk|internal)\s*|(?:\/dev\/)?sata)([1-9]\d?)$/i.exec(champ.trim());
    if (m && baieSynologyValide(Number(m[1]))) return Number(m[1]);
    const dev = /^(?:\/dev\/)?sd([a-z])$/.exec(champ);
    if (dev) return dev[1].charCodeAt(0) - 96;
  }
  return null;
}

function remplissage(volume) {
  const total = nombre(volume.total_size ?? volume.size?.total);
  if (!(total > 0)) return null;
  const libre = nombre(volume.free_size ?? volume.size?.free);
  const utilise = nombre(volume.used_size ?? volume.size?.used ?? (libre === null ? null : total - libre));
  if (!(utilise !== null && utilise >= 0 && utilise <= total)) return null;
  return Math.round(utilise / total * 10_000) / 100;
}

function nettoyage(lignes) {
  const valeurs = lignes.map((ligne) => {
    const valeur = ligne.scrubbing ?? ligne.data_scrubbing ?? ligne.scrubbing_status;
    if (valeur === true || valeur === 1 || valeur === 'running' || valeur === 'scrubbing') return 1;
    if (valeur === false || valeur === 0 || valeur === 'idle' || valeur === 'finished') return 0;
    const statut = ligne.status ?? ligne.raid_status;
    if (statut === 13 || statut === '13' || ['scrubbing', 'data_scrubbing'].includes(statut)) return 1;
    return etat(statut) === null ? null : 0;
  });
  return valeurs.includes(1) ? 1 : valeurs.length && valeurs.every((v) => v === 0) ? 0 : null;
}

export function disquesInternesSynology(stockage) {
  const disques = lectureCourte(stockage, 'disks', 'disk_info');
  if (!disques) return null;
  return disques.filter((d) => {
    const emplacement = d.location?.type ?? d.interface ?? d.location;
    return !EXTERNE.has(String(emplacement).toLowerCase()) && !ABSENT.has(String(d.status).toLowerCase());
  });
}

export function lireDisquesSynology(stockage) {
  const disques = disquesInternesSynology(stockage);
  if (disques === null) return null;
  const baies = new Map();
  for (const disque of disques) {
    const position = numeroBaieSynology(disque);
    if (position === null || baies.has(position)) continue;
    const statut = disque.overview_status ?? disque.status;
    const code = typeof statut === 'string' ? statut.trim().toLowerCase().replace(/[ -]/g, '_') : statut;
    const anomalie = etatDisque(disque);
    const etatBaie = etatSmartSynology(disque) === 'erreur' ? 'erreur' : ENTRETIEN.has(code) || [13, '13', 'degraded', 'warning'].includes(code) ? 'attention'
      : anomalie === 0 ? 'ok' : anomalie === 1 ? 'erreur' : 'inconnu';
    const temperature = nombre(disque.temp ?? disque.temperature);
    baies.set(position, { position, etat: etatBaie,
      temperature: temperature !== null && temperature >= 0 && temperature <= 100 ? temperature : null,
      modele: [disque.model, disque.model_name].find(v => typeof v === 'string' && v.trim())?.trim() });
  }
  return [...baies.values()].sort((a, b) => a.position - b.position);
}

export const CHEMIN_STOCKAGE_DSM = '/webapi/entry.cgi?api=SYNO.Storage.CGI.Storage&version=1&method=load_info';

export async function lireInventaireDisquesSynology(json) {
  const reponse = await json(CHEMIN_STOCKAGE_DSM).catch(() => null);
  const disques = reponse?.success === true ? lireDisquesSynology(reponse.data) : null;
  if (disques === null) throw new Error('Stockage DSM indisponible');
  return disques;
}

export function mesuresSynology(stockage, systeme = null) {
  const disques = disquesInternesSynology(stockage);
  const groupes = lectureCourte(stockage, 'storagePools', 'storage_pools', 'pools', 'groups', 'raids');
  const volumes = lectureCourte(stockage, 'volumes', 'volume_info');
  if (!disques && !groupes && !volumes) throw new Error('Stockage DSM indisponible');
  const mesures = {};
  if (disques) {
    mesures.nas_count = disques.length;
    const connus = new Set();
    for (const disque of disques) {
      const numero = numeroBaieSynology(disque);
      if (!numero || connus.has(numero)) continue;
      connus.add(numero);
      const temperature = nombre(disque.temp ?? disque.temperature);
      if (temperature !== null && temperature >= 0 && temperature <= 100) mesures['nas_t_' + numero] = temperature;
      const statut = etatDisque(disque);
      if (statut !== null) mesures['nas_disk_' + numero] = statut;
    }
  }
  const capacites = [...(volumes ?? []), ...(lectureCourte(systeme, 'vol_info') ?? [])]
    .map(remplissage).filter(Number.isFinite);
  if (capacites.length) mesures.nas_volume = Math.max(...capacites);
  const stockageConnu = [...(groupes ?? []), ...(volumes ?? [])];
  const etats = stockageConnu.map((ligne) => etat(ligne.status ?? ligne.raid_status));
  if (etats.includes(1)) mesures.nas_raid = 1;
  else if (etats.length && etats.every((v) => v === 0)) mesures.nas_raid = 0;
  const scrub = nettoyage(groupes?.length ? groupes : stockageConnu);
  if (scrub !== null) mesures.nas_scrub = scrub;
  return mesures;
}

export async function lireStockageSynology(json) {
  const [stockage, systeme, maj] = await Promise.all([
    json(CHEMIN_STOCKAGE_DSM),
    json('/webapi/entry.cgi?api=SYNO.Core.System&version=3&method=info&type=%22storage%22').catch(() => null),
    lireMiseAJourDsm(json),
  ]);
  if (stockage?.success !== true) throw new Error('Stockage DSM indisponible');
  const mesures = mesuresSynology(stockage.data, systeme?.success === true ? systeme.data : null);
  if (maj) mesures.nas_maj = Number(maj.disponible);
  return mesures;
}


export async function sonderSmbSynology(adresse, connecter = createConnection) {
  let hote;
  try { hote = new URL(adresse).hostname; } catch { return null; }
  if (!isIPv4(hote) || !/^(?:10\.|192\.168\.|172\.(?:1[6-9]|2\d|3[01])\.)/.test(hote)) return null;
  return new Promise((resoudre) => {
    const socket = connecter({ host: hote, port: 445 });
    socket.setTimeout(2000);
    const terminer = (mesure) => {
      socket.destroy();
      resoudre(mesure);
    };
    socket.once('connect', () => terminer(0));
    socket.once('error', () => terminer(1));
    socket.once('timeout', () => terminer(1));
  });
}
