// Alertes de sécurité vers Discord (webhook). L'adresse du webhook est un secret : elle est lue dans un fichier (DISCORD_WEBHOOK_FILE),
// jamais affichée, jamais journalisée, jamais envoyée au navigateur. Aucune redirection suivie, délai court, débit limité.
import { cheminsDonnees } from './chemins-donnees.js';
import { readFile } from 'node:fs/promises';
import { closeSync, existsSync, openSync, readFileSync, realpathSync, renameSync, writeFileSync } from 'node:fs';
import { isAbsolute, join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { ALIAS_SUPERVISION, FAMILLES_SUPERVISION } from './disposition.js';
import { creerCollecteur, creerSupervision, creerWebhooks } from './supervision/index.js';
import { nomRepliSalon, SALONS_GERES } from './supervision/webhooks.js';
import { ID_CAPTEUR_HWMON, lireCapteursHwmon, MAX_CAPTEURS_HWMON } from './supervision/hwmon.js';
import { MAX_CPU_CONTENEURS, NOM_CONTENEUR, PAS, mettreEnFileNotification } from './supervision/stockage.js';
import { lireAnomalies, presenterAnomalies } from './supervision/anomalies.js';
import { lireInfosDisques, MAX_DISQUES_SUPERVISION } from './sources/disques.js';
import { lireCapacitesVolumes } from './supervision/collecte.js';
import { temperatureFreebox } from './prive/sources/freebox-native.js';
import {
  choixNotification, creerCentreNotifications, decrireApplicationsNotifications, decrireSourcesNotifications, decrireThemesNotifications, echeancePause, enSilence, RETENTION_CENTRE,
  graviteNotification, presenterNotifications, sortDiscord, sourceNotification, SOURCE_ANYCUBIC, SOURCES_NOTIFICATIONS, texteNotification, entreeAuCentre, detailNotification, texteDetailConnexion,
} from './supervision/centre-notifications.js';
import { creerLecteurHoteSupervision } from './supervision/hote.js';
import { noterJournal } from './supervision/journal.js';
import { fuseauRegional } from '../web/public/region.js';

const WEBHOOK = /^https:\/\/(?:discord|discordapp)\.com\/api\/webhooks\/[0-9]{5,25}\/[A-Za-z0-9_-]{20,120}$/;
const MAX_PAR_MINUTE = 6;          // budget des connexions réussies (et de tout message sans priorité)
const MAX_REFUS_PAR_MINUTE = 2;    // budget distinct pour les refus/blocages : le surplus est regroupé dans le message suivant
const MAX_ALERTES_SECURITE_PAR_MINUTE = 3;    // une place pour chacun des trois types d’alerte immédiate

export function creerNotifieur({ env = process.env, journal = () => {}, appeler = fetch } = {}) {
  const fichier = env.DISCORD_WEBHOOK_FILE;
  const lireWebhook = () => env.DISCORD_WEBHOOK?.trim();
  const budgets = {
    succes: { file: [], max: MAX_PAR_MINUTE },
    refus: { file: [], max: MAX_REFUS_PAR_MINUTE },
    securite: { file: [], max: MAX_ALERTES_SECURITE_PAR_MINUTE },
  };
  let refusRegroupes = 0;
  return {
    get disponible() { return Boolean(lireWebhook() || fichier); },
    // Envoie un message court. Renvoie true si Discord a accepté ; n'échoue jamais (une alerte ne doit pas bloquer une connexion).
    async envoyer(texte, { priorite = 'succes' } = {}) {
      const direct = lireWebhook();
      if (!direct && !fichier) return false;
      const t = Date.now();
      const refus = priorite === 'refus';
      const { file, max } = Object.hasOwn(budgets, priorite) ? budgets[priorite] : budgets.succes;
      while (file.length && t - file[0] >= 60_000) file.shift();
      if (file.length >= max) { if (refus) refusRegroupes += 1; return false; }
      file.push(t);
      if (refus && refusRegroupes > 0) { texte = `${texte} (+${refusRegroupes} autres refus regroupés)`; refusRegroupes = 0; }
      try {
        const adresse = direct || (await readFile(fichier, 'utf8')).trim();
        if (!WEBHOOK.test(adresse)) throw new Error('adresse de webhook invalide');
        const rep = await appeler(adresse, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ content: String(texte).slice(0, 300), allowed_mentions: { parse: [] } }), redirect: 'error', signal: AbortSignal.timeout(4000) });
        if (!rep.ok) throw new Error('refusé');
        return true;
      } catch {
        try { journal('[notifications] envoi impossible'); } catch { /* le journal ne doit rien changer */ }
        return false;
      }
    },
  };
}

const MESURES = {
  cpu: [['cpu', 'CPU', '%']],
  memoire: [['memoire', 'Mémoire', '%']],
  reseau: [['reception', 'Réception', 'o/s'], ['emission', 'Émission', 'o/s']],
  disques: [['disqueLecture', 'Lecture', 'o/s'], ['disqueEcriture', 'Écriture', 'o/s']],
  temperatures: [['temperature', 'Processeur', '°C']],
  freebox: [['fbx_descendant', 'Descendant', 'kB/s'], ['fbx_montant', 'Montant', 'kB/s']],
  equipements: [['t_nexus', 'Serveur', '°C'], ['t_synology', 'Synology', '°C'], ['t_freebox', 'Freebox', '°C']],
  nas: [['nas_cpu', 'Processeur', '%'], ['nas_ram', 'Mémoire', '%'], ['nas_reception', 'Réception', 'o/s'],
    ['nas_emission', 'Émission', 'o/s'], ['t_synology', 'Température', '°C']],
};
const MINUTE = 60_000;
const FENETRES = {
  '1h': { pasMs: PAS, nombre: 12 },
  '24h': { pasMs: PAS, nombre: 288 },
  '7j': { pasMs: 60 * MINUTE, nombre: 168 },
  '30j': { pasMs: 180 * MINUTE, nombre: 240 },
};
function interfaceReseauValide(nom) {
  return typeof nom === 'string' && /^[A-Za-z0-9_.-]{1,15}$/.test(nom) &&
    !/^\d{1,3}(?:\.\d{1,3}){3}$/.test(nom) ? nom : null;
}
const ALERTES = ['raid', 'temperature', 'espace', 'vpn', 'memoire', 'conteneurs', 'systemd', 'synology',
  'montages', 'maintenance', 'misesajour'];
const DISPONIBLES = new Set([...ALERTES, 'bilan08', 'bilan21']);
const ECRIVAINS = new Set();

export function destinationsSupervision(env, coffre) {
  const destinations = Object.create(null);
  for (const [nom, contenu] of Object.entries(env)) {
    if (typeof contenu !== 'string' || !contenu.trim()) continue;
    const variable = /^SUPERVISION_WEBHOOK_([A-Z][A-Z0-9_]{0,35})$/.exec(nom)?.[1];
    if (!variable) continue;
    const fichier = variable.endsWith('_FILE');
    const alias = (fichier ? variable.slice(0, -5) : variable).toLowerCase().replaceAll('_', '-');
    if (!ALIAS_SUPERVISION.test(alias)) continue;
    destinations[alias] ??= {};
    destinations[alias][fichier ? 'fichier' : 'valeur'] = contenu;
  }
  // L’ancien nom reste résolu dans les deux sens sans dupliquer une adresse dans le coffre.
  const lire = (id) => {
    const canonique = id === 'journaux-synology' ? 'synology-logs' : id;
    const nom = 'SUPERVISION_WEBHOOK_' + canonique.toUpperCase().replaceAll('-', '_');
    const repli = nomRepliSalon(nom);
    const valeur = repli ? coffre?.lire(nom) : undefined;
    if (valeur === '-') return undefined;
    if (valeur) return { valeur };
    const configuration = destinations[canonique] ?? (canonique === 'synology-logs' ? destinations['journaux-synology'] : undefined);
    if (configuration || !repli) return configuration;
    const copie = coffre?.lire(repli);
    return copie && copie !== '-' ? { valeur: copie } : undefined;
  };
  const ids = [...new Set([...SALONS_GERES, 'journaux-synology', ...Object.keys(destinations)])];
  return new Proxy(Object.create(null), {
    get: (_, id) => ids.includes(id) ? lire(id) : undefined,
    ownKeys: () => ids.filter((id) => lire(id)),
    getOwnPropertyDescriptor: (_, id) => ids.includes(id) && lire(id)
      ? { configurable: true, enumerable: true } : undefined,
  });
}

function ecrireDate(fichier, nom, date) {
  const temporaire = fichier + '.tmp';
  writeFileSync(temporaire, JSON.stringify({ [nom]: date }), { mode: 0o600 });
  renameSync(temporaire, fichier);
}

function dateDernierEnvoi(fichier) {
  try {
    const date = JSON.parse(readFileSync(fichier, 'utf8')).date;
    return Number.isSafeInteger(date) && date > 0 ? date : null;
  } catch { return null; }
}

// Processeur par conteneur sur 24 h, au format des courbes de supervision (séries et points tous les 5 minutes, trous à null).
export function lireCpuConteneurs(db, date) {
  const fin = Math.floor(date / PAS) * PAS, debut = fin - 287 * PAS;
  let lignes = [];
  try { lignes = db.prepare('SELECT date, nom, cpu FROM cpu_conteneurs WHERE date BETWEEN ? AND ? ORDER BY date').all(debut, fin); }
  catch { /* Table absente : supervision jamais lancée. */ }
  const noms = [...new Set(lignes.map(({ nom }) => nom))].filter((nom) => NOM_CONTENEUR.test(nom))
    .sort((a, b) => a.localeCompare(b)).slice(0, MAX_CPU_CONTENEURS);
  const index = new Map(noms.map((nom, i) => [nom, i]));
  const points = Array.from({ length: 288 }, (_, i) => ({ date: debut + i * PAS, valeurs: noms.map(() => null) }));
  for (const { date: d, nom, cpu } of lignes) {
    const i = (d - debut) / PAS;
    if (Number.isInteger(i) && index.has(nom)) points[i].valeurs[index.get(nom)] = cpu;
  }
  return { pasMs: PAS, series: noms.map((nom) => ({ nom, unite: '%' })), points, dateDernierReleve: lignes.at(-1)?.date ?? null };
}
// Relevé de la source des conteneurs : [[nom, pourcentage], …] des conteneurs actifs. Jamais les données de démonstration.
export function cpuConteneursDepuis(reponse) {
  if (!reponse || reponse.demo === true || !Array.isArray(reponse.elements)) return [];
  return reponse.elements.filter((c) => c?.etat === 'running' && typeof c.nom === 'string' && Number.isFinite(c.cpu) && c.cpu >= 0)
    .map(({ nom, cpu }) => [nom, cpu]);
}

export function lireCourbe(db, mesure, fenetre, date, disques = []) {
  const detailles = mesure === 'disques' && disques.length > 0;
  const capteurs = mesure === 'capteurs';
  const dateDsm = mesure === 'nas' && (fenetre === '1h' || fenetre === '24h');
  const champs = capteurs ? db.prepare(`
    SELECT capteur.key AS id, json_extract(capteur.value, '$[0]') AS nom, MAX(date) AS dernier
    FROM mesures, json_each(mesures.valeurs, '$.hwmon') AS capteur
    WHERE date BETWEEN ? AND ?
    GROUP BY capteur.key ORDER BY dernier DESC, id LIMIT ?
  `).all(date - 30 * 24 * 60 * MINUTE, date, MAX_CAPTEURS_HWMON)
    .filter(({ id, nom }) => ID_CAPTEUR_HWMON.test(id) && typeof nom === 'string')
    .sort((a, b) => a.nom.localeCompare(b.nom, 'fr') || a.id.localeCompare(b.id))
    .map(({ id, nom }) => ['hwmon.' + id + '[1]', nom, '°C', null, id])
    : detailles ? disques.slice(0, MAX_DISQUES_SUPERVISION).map(({ dev, nom }) => ['dl_' + dev, nom, 'o/s', 'de_' + dev, dev])
    : mesure === 'temperatures' ? [...disques.slice(0, MAX_DISQUES_SUPERVISION - 1)
      .map(({ dev, nom }) => ['t_' + dev, nom, '°C', null, dev]), ...MESURES.temperatures]   // mêmes positions que le widget Disques pour comparer ; le processeur en dernier
      : MESURES[mesure];
  const { pasMs, nombre } = FENETRES[fenetre];
  const fin = Math.floor(date / pasMs) * pasMs;
  const debut = fin - (nombre - 1) * pasMs;
  const maintenant = Math.floor(date / PAS) * PAS;
  // Les chemins JSON sont liés comme paramètres, y compris pour les noms de périphériques.
  const chemins = champs.flatMap(([cle, , , ecriture]) => ecriture ? ['$.' + cle, '$.' + ecriture] : ['$.' + cle]);
  const extraire = chemins.map((_, i) => `json_extract(valeurs, ?) AS m${i}`).join(', ');
  const valeurs = champs.map(([, , unite], i) => detailles ? `(m${i * 2} + m${i * 2 + 1})`
    : unite === 'kB/s' ? `(m${i} / 1000.0)` : 'm' + i);
  const agreger = valeurs.flatMap((v, i) => {
    const colonnes = [`AVG(${v}) AS v${i}, COUNT(${v}) AS n${i}`];
    if (detailles) colonnes.push(`AVG(CASE WHEN ${v} IS NOT NULL THEN m${i * 2} END) AS l${i}`,
      `AVG(CASE WHEN ${v} IS NOT NULL THEN m${i * 2 + 1} END) AS e${i}`);
    return colonnes;
  });
  // Le relevé DSM peut être partagé avec la lecture en direct : conserver sa date pour le dédupliquer.
  const lignes = champs.length ? db.prepare(`
    SELECT CAST(date / ? AS INTEGER) * ? AS debut, ${agreger.join(', ')}
    ${dateDsm ? ", MAX(json_extract(valeurs, '$.nas_date')) AS dateReleve" : ''}
    FROM (SELECT date, ${extraire}${dateDsm ? ', valeurs' : ''} FROM mesures WHERE date BETWEEN ? AND ?) GROUP BY debut
  `).all(pasMs, pasMs, ...chemins, debut, maintenant) : [];
  const parDate = new Map(lignes.map((ligne) => [ligne.debut, ligne]));
  let partiels = 0;
  const points = Array.from({ length: nombre }, (_, i) => {
    const date = debut + i * pasMs;
    const ligne = parDate.get(date);
    const attendus = (Math.min(date + pasMs - PAS, maintenant) - date) / PAS + 1;
    if (ligne && champs.some((_, i) => ligne['n' + i] > 0 && ligne['n' + i] < attendus)) partiels++;
    const point = { date, valeurs: champs.map((_, i) => ligne?.['v' + i] ?? null) };
    if (Number.isSafeInteger(ligne?.dateReleve)) point.dateReleve = ligne.dateReleve;
    if (detailles) point.details = point.valeurs.map((v, i) =>
      v === null ? null : { lecture: ligne['l' + i], ecriture: ligne['e' + i] });
    return point;
  });
  const derniere = champs.length ? db.prepare(`
    SELECT MAX(date) AS date FROM (SELECT date, ${extraire} FROM mesures WHERE date BETWEEN ? AND ?)
    WHERE ${valeurs.map((v) => `${v} IS NOT NULL`).join(' OR ')}
  `).get(...chemins, maintenant - 30 * 24 * 60 * MINUTE, maintenant).date : null;
  const ageSecondes = derniere === null ? null : Math.floor((date - derniere) / 1000);
  return {
    fenetre, pasMs, series: champs.map(([, nom, unite, , id]) => ({ nom, unite, ...(id && { id }) })), points,
    dateDernierReleve: derniere, ageSecondes, ancien: ageSecondes !== null && ageSecondes >= 15 * 60,
    trous: points.filter((p) => p.valeurs.some((v) => v === null)).length, partiels,
  };
}

const MOMENT_VERS_TYPE = { matin: 'bilan08', soir: 'bilan21', 8: 'bilan08', 21: 'bilan21', '08': 'bilan08' };
// Les anciens envois en attente s’appelaient « bilan » : on retrouve le moment d’après l’heure inscrite dans le texte.
function familleEnvoi(alias, texte) {
  if (alias !== 'bilan') return alias;
  const heure = /^Bilan [^·\r\n]{1,48} · \d{4}-\d{2}-\d{2} (\d{2}):\d{2} /.exec(texte)?.[1];
  return heure ? (Number(heure) < 12 ? 'bilan08' : 'bilan21') : '';
}

const BILANS_DEFAUT = { matin: { actif: true, heure: '08:00' }, soir: { actif: true, heure: '21:00' } };
// Réglages des bilans lus à chaque relevé : un changement d’heure s’applique sans redémarrage.
function lireBilansReglages(configuration) {
  const b = configuration?.alertesPortail?.bilans;
  return {
    matin: { ...BILANS_DEFAUT.matin, ...b?.matin }, soir: { ...BILANS_DEFAUT.soir, ...b?.soir },
    respecterSilence: b?.respecterSilence === true,
  };
}

// Les relevés annexes n’interrompent ni les alertes ni les mesures du serveur.
export async function collecterMesuresAppareils(privees, mesures, indisponibilites, types = new Set()) {
  const tenter = (f) => Promise.resolve().then(f).catch(() => null);
  const [connexion, systeme, synology] = await Promise.all([
    tenter(() => privees?.lireFreeboxNative?.('connexion')), tenter(() => privees?.lireFreeboxNative?.('systeme')),
    tenter(() => privees?.lireCarteSynology?.()),
  ]);
  if (types.has('freebox')) indisponibilites.freebox = connexion == null;
  return {
    fbx_descendant: connexion?.rate_down ?? null, fbx_montant: connexion?.rate_up ?? null,
    t_nexus: mesures.temperature ?? null,
    t_synology: null,
    ...mesuresActiviteNas(synology),
    t_freebox: temperatureFreebox(systeme),
  };
}

function mesuresActiviteNas(carte) {
  if (!carte || carte.demo === true) return {};
  const lire = (mesures, nom) => mesures?.find((m) => m.libelle === nom)?.valeur;
  const interfaces = (carte.sections ?? []).filter((s) => /réseau|reseau|interface|connexion/i.test(s.titre));
  // Les interfaces agrégées donnent déjà le débit de leurs ports.
  const bonds = interfaces.filter((s) => /bond/i.test(s.titre));
  const debit = (nom) => {
    const valeurs = (bonds.length ? bonds : interfaces).map((s) => lire(s.mesures, nom)).filter(Number.isFinite);
    return valeurs.length ? valeurs.reduce((total, valeur) => total + valeur, 0) : null;
  };
  const valeurs = {
    nas_cpu: lire(carte.mesures, 'Processeur'), nas_ram: lire(carte.mesures, 'RAM'),
    nas_reception: debit('Réception'), nas_emission: debit('Émission'),
    t_synology: lire(carte.mesures, 'Temp. NAS') ?? lire(carte.mesures, 'Température interne')
      ?? lire(carte.sections?.find((s) => s.titre === 'Système')?.mesures, 'Temp. CPU'),
  };
  if (Number.isSafeInteger(carte.dateReleve)) valeurs.nas_date = carte.dateReleve;
  return Object.fromEntries(Object.entries(valeurs).filter(([, valeur]) => Number.isFinite(valeur)));
}

export function creerCycleSupervision({
  env, envSources = env, cameras, dossierDonnees, lireReglages, lireConfiguration, destinations, journal, appeler, notifieur,
  horloge = Date.now, mesurer, lireVpn, lireActiviteBilan, complementBilan, privees, releverActivite, lireConteneursAttendus = () => [], lireLectures, atelierDisponible = () => false,
  contributionsModules,
}) {
  const actif = env.SUPERVISION_ACTIVE === '1';
  const racine = env.SUPERVISION_RACINE || '/lecture/supervision';
  const racineSys = env.DISQUES_SYS && isAbsolute(env.DISQUES_SYS) ? env.DISQUES_SYS : null;
  const hote = creerLecteurHoteSupervision({ racine, montages: env.SUPERVISION_MONTAGES });
  const fichier = cheminsDonnees(realpathSync(dossierDonnees)).supervision;
  const { supervisionBattement: heartbeat, supervisionEnvoi: traceEnvoi, supervisionCompteurs } = cheminsDonnees(dossierDonnees);
  const envoyer = creerWebhooks({ destinations, journal, appeler });
  const limites = new Map();
  let minuteur, enCours, moteur, lecteur, signature, demarre = false, fermeture;
  let dernierEnvoi = actif ? dateDernierEnvoi(traceEnvoi) : null;
  const avertir = () => { try { journal('[supervision] relevé indisponible'); } catch { /* journal facultatif */ } };
  const collecter = mesurer || (actif && isAbsolute(racine) ? creerCollecteur({
    racine, racineSys, interfaceReseau: env.SUPERVISION_INTERFACE,
    disque: env.SUPERVISION_DISQUE, volume: env.SUPERVISION_VOLUME, fichierEtat: supervisionCompteurs,
  }) : null);
  const configuration = () => lireConfiguration?.() ?? { supervision: lireReglages?.() };
  // Pauses par source : base de supervision (elles survivent à un redémarrage) et reflet en mémoire.
  let pauses = null;
  function lirePauses() {
    if (pauses) return pauses;
    pauses = new Map();
    try {
      avecBase((db) => {
        db.exec('CREATE TABLE IF NOT EXISTS pauses_notifications (source TEXT PRIMARY KEY, jusqua INTEGER NOT NULL) STRICT');
        for (const { source, jusqua } of db.prepare('SELECT source, jusqua FROM pauses_notifications').all()) {
          if (Object.hasOwn(SOURCES_NOTIFICATIONS, source) && source !== 'securite' && Number.isSafeInteger(jusqua)) pauses.set(source, jusqua);
        }
      });
    } catch { avertir(); }
    return pauses;
  }
  const sourceEnPause = (type, date) => {
    const source = sourceNotification(type);
    return Boolean(source && source !== 'securite' && (lirePauses().get(source) ?? -Infinity) > date);
  };
  // Une source en pause garde tout sauf son salon Discord.
  const acheminement = (nom, gravite, date, options) => {
    const choix = choixNotification(configuration(), nom, destinations, { gravite, date, ...options });
    return choix.alias && sourceEnPause(nom, date) ? { ...choix, alias: null, pause: true } : choix;
  };
  const derniereSecurite = new Map(), dernierBilanManuel = new Map();

  function avecBase(action) {
    closeSync(openSync(fichier, 'a', 0o600));
    const db = new DatabaseSync(fichier);
    try { return action(db); }
    finally { db.close(); }
  }
  function avecCentre(action) {
    closeSync(openSync(fichier, 'a', 0o600));
    const db = new DatabaseSync(fichier);
    try { return action(creerCentreNotifications(db)); }
    finally { db.close(); }
  }
  const nomsCameras = () => (cameras?.noms() ?? []).filter((nom) => {
    const prefixe = 'CAMERA_' + nom.toUpperCase();
    return envSources[prefixe + '_URL'] || env.GO2RTC_EMBARQUE === '1' && envSources[prefixe + '_RTSP'];
  }).slice(0, 8);
  const lireAppareils = () => [
    ...(envSources.FREEBOX_URL && envSources.FREEBOX_APP_TOKEN ? ['freebox'] : []),
    ...(envSources.IMPRIMANTE_URL ? ['imprimante'] : []),
    ...(nomsCameras().length ? ['camera'] : []),
  ];
  async function releverCameras() {
    const noms = nomsCameras();
    if (!noms.length) return null;
    const etats = await Promise.allSettled(noms.map(async (nom) => cameras.lire(nom)));
    return etats.some((etat) => etat.status === 'rejected' || !etat.value);
  }
  function typesDisponibles() {
    const types = new Set(demarre && moteur ? DISPONIBLES : []);
    if (demarre && moteur) {
      if (!envSources.GLUETUN_URL || !(envSources.GLUETUN_API_KEY || envSources.GLUETUN_API_KEY_FILE)) types.delete('vpn');
      if (!envSources.DOCKER_SOCKET) types.delete('conteneurs');
      if (!(envSources.DOCKHAND_URL && envSources.DOCKHAND_USERNAME && envSources.DOCKHAND_PASSWORD)) types.delete('misesajour');
      if (!envSources.SYNOLOGY_URL) types.delete('synology');
      if (!env.SUPERVISION_MONTAGES || !existsSync(join(racine, 'proc/mounts'))) types.delete('montages');
      if (!existsSync(join(racine, 'systemd/failed'))) types.delete('systemd');
      if (!envSources.DOCKER_SOCKET && !existsSync(join(racine, 'proc/sys/kernel/osrelease')) &&
          !existsSync(join(racine, 'apt/marker'))) types.delete('maintenance');
      for (const type of lireAppareils()) types.add(type);
    }
    for (const type of SOURCES_NOTIFICATIONS.securite.types) types.add(type);
    if (atelierDisponible()) {
      for (const type of SOURCES_NOTIFICATIONS[SOURCE_ANYCUBIC].types) types.add(type);
    }
    return types;
  }

  // Salon #logs d’un groupe pour le journal d’activité, ou null (journal éteint, notifications en pause ou salon absent).
  function destinationJournal(groupe) {
    const pref = configuration().alertesPortail;
    if (pref?.autoriser === false || pref?.discord === false || pref?.journal?.actif === false) return null;
    const alias = groupe + '-logs';
    return Object.hasOwn(destinations, alias) ? alias : null;
  }

  async function acheminer(famille, texte, image, gravite = 'info') {
    const journalGroupe = /^journal-(nexus|synology)$/.exec(famille)?.[1];
    const bilanEquipement = /^bilan-(synology)-(matin|soir|08|21)$/.exec(famille);
    const bilanNexus = /^bilan-(matin|soir)$/.exec(famille);
    const type = bilanEquipement ? MOMENT_VERS_TYPE[bilanEquipement[2]] : bilanNexus ? MOMENT_VERS_TYPE[bilanNexus[1]] : familleEnvoi(famille, texte);
    // Le silence programmé retient les messages dans la file ; il ne s’applique aux bilans que si le propriétaire l’a demandé.
    const ignorerSilence = !(type.startsWith('bilan') && lireBilansReglages(configuration()).respecterSilence);
    const destination = journalGroupe ? destinationJournal(journalGroupe)
      : acheminement(type, gravite ?? 'info', horloge(), { ignorerSilence, groupeBilan: bilanEquipement?.[1] }).alias;
    // Une désactivation annule l'envoi en attente. La date affichée n'est mise à jour que par Discord.
    if (!destination) return { livre: true };
    const attente = (limites.get(destination) ?? 0) - horloge();
    if (attente > 0) return { livre: false, attendre: attente };
    const resultat = await envoyer(destination, texte, image);
    if (resultat.attendre > 0) limites.set(destination, horloge() + resultat.attendre);
    if (resultat.livre) {
      dernierEnvoi = horloge();
      try { ecrireDate(traceEnvoi, 'date', dernierEnvoi); } catch { avertir(); }
    }
    return resultat;
  }

  let sain = false;
  function configurer() {
    const appareils = lireAppareils();
    const familles = [...ALERTES, ...appareils];
    const active = (nom) => acheminement(nom, 'critique', horloge()).active;
    // Toutes les familles restent surveillées : l’historique garde aussi ce qui est coupé dans Réglages (masqué),
    // et l’envoi Discord est décidé à chaque événement par l’acheminement.
    const alertes = Object.fromEntries(familles.map((famille) => [famille, famille]));
    const heures = lireBilansReglages(configuration());
    const bilan = (active('bilan08') && heures.matin.actif) || (active('bilan21') && heures.soir.actif) ? 'bilan' : undefined;
    const rapportsActifs = active('bilan08') || active('bilan21');
    const prochaine = JSON.stringify([alertes, bilan, rapportsActifs, contributionsModules]);
    if (moteur && prochaine === signature) return;
    moteur?.fermer();
    moteur = null;
    moteur = creerSupervision({
      fichier, alertes, bilan, horloge, envoyer: acheminer, acheminement,
      disquesAttendus: Number(env.SYNOLOGY_DISQUES_ATTENDUS),
      silence: (date) => enSilence(configuration(), date),
      bilans: () => lireBilansReglages(configuration()),
      respecterSilenceBilans: () => lireBilansReglages(configuration()).respecterSilence,
      journalActif: () => configuration().alertesPortail?.journal?.actif !== false,
      complementBilan,
      contributionsModules,
      async preparerBilan(date) {
        const [disques, plex] = await Promise.all([
          lireInfosDisques(racineSys), lireActiviteBilan?.(date).catch(() => null),
        ]);
        return { disques, plex };
      },
      async collecter(date) {
        const [mesures, hwmon] = await Promise.all([collecter(date), lireCapteursHwmon(racineSys)]);
        mesures.hwmon = hwmon;
        const anomalies = {};
        const relevesAppareils = collecterMesuresAppareils(privees, mesures, anomalies,
          new Set(appareils.filter((id) => alertes[id])));
        const camera = alertes.camera ? releverCameras() : null;
        const imprimante = alertes.imprimante ? Promise.resolve().then(() => privees?.lireEtatNatif?.('imprimante'))
          .catch(() => 'unavailable') : null;
        const activite = Promise.resolve().then(() => releverActivite?.(date)).catch(() => undefined);
        // Lectures Plex en cours (nombre seulement : ni titre, ni utilisateur). Les données de démonstration sont ignorées.
        const lectures = Promise.resolve().then(() => lireLectures?.()).then((r) =>
          r && r.demo !== true && Array.isArray(r.lectures) ? r.lectures.filter((l) => l?.etat === 'lecture').length : undefined).catch(() => undefined);
        if (alertes.vpn && lireVpn) {
          try {
            const vpn = await lireVpn();
            if (!vpn.demo) mesures.vpn = Number(vpn.etat !== 'securise');
          } catch { mesures.vpn = 1; }
        }
        if (alertes.espace || rapportsActifs) {
          const capacites = await lireCapacitesVolumes(racine);
          for (const { id, utilise, libre } of capacites) {
            const total = utilise + libre;
            if (Number.isSafeInteger(total) && total > 0) mesures['volume_' + id] = Math.round(10000 * utilise / total) / 100;
          }
        }
        if (alertes.montages) Object.assign(mesures, await hote.lireMontages());
        if (alertes.systemd) {
          const echecs = await hote.lireSystemd();
          if (echecs !== null) mesures.systemdEchecs = echecs;
        }
        if (alertes.maintenance) Object.assign(mesures, await hote.lireMaintenance());
        const surveillerDocker = Boolean(alertes.conteneurs || alertes.maintenance || rapportsActifs);
        if (surveillerDocker && privees?.lireInventaireSupervision) {
          try {
            const inventaire = await privees.lireInventaireSupervision({ images: Boolean(alertes.maintenance) });
            if (inventaire && Array.isArray(inventaire.conteneurs)) {
              const elements = inventaire.conteneurs;
              mesures.dockerActifs = elements.filter((c) => c.etat === 'running').length;
              mesures.dockerEtats = elements.filter((c) => typeof c?.nom === 'string').map((c) => [c.nom, c.etat]);
              if (alertes.conteneurs || rapportsActifs) {
                const noms = new Set([...lireConteneursAttendus(), ...(env.SUPERVISION_CONTENEURS || '').split(',')]
                  .map((nom) => typeof nom === 'string' ? nom.trim() : '')
                  .filter((nom) => /^[a-zA-Z0-9][a-zA-Z0-9_.-]{0,127}$/.test(nom)));
                const parNom = new Map(elements.filter((c) => typeof c?.nom === 'string').map((c) => [c.nom, c]));
                mesures.dockerNomsEnDefaut = [...noms].filter((nom) => {
                  const c = parNom.get(nom);
                  return !c || c.sante === 'unhealthy' || !['running', 'inconnu'].includes(c.etat);
                });
                mesures.dockerEnDefaut = mesures.dockerNomsEnDefaut.length;
              }
              if (alertes.maintenance && Number.isSafeInteger(inventaire.empreinteImages)) {
                mesures.maint_docker = inventaire.empreinteImages;
              }
              if (alertes.maintenance && Number.isSafeInteger(inventaire.empreinteConteneurs))
                mesures.maint_conteneurs = inventaire.empreinteConteneurs;
              if (alertes.maintenance && Array.isArray(inventaire.maintenanceInventaire))
                mesures.maintenanceInventaire = inventaire.maintenanceInventaire;
            }
          } catch { /* Les indicateurs Docker restent inconnus si le proxy est indisponible. */ }
        }
        if (alertes.misesajour && privees) {
          try {
            let attente;
            if (privees.lireMisesAJourSupervision) {
              attente = await privees.lireMisesAJourSupervision();
            } else {
              const dockhand = await privees.lire?.('service', 'dockhand');
              attente = dockhand?.demo !== true && dockhand?.etat === 'ok'
                ? dockhand.valeurs?.find((v) => v.libelle === 'Mises à jour en attente')?.valeur : null;
            }
            if (Number.isSafeInteger(attente) && attente >= 0) mesures.misesAJour = attente;
          } catch { /* Source indisponible : ne pas assimiler une panne à zéro mise à jour. */ }
        }
        if ((alertes.synology || rapportsActifs) && privees) {
          try {
            const synology = await privees.lireSupervisionSynology?.();
            if (synology) {
              Object.assign(mesures, synology);
              mesures.nas_indisponible = 0;
            }
          } catch { mesures.nas_indisponible = 1; }
          try {
            const smb = await privees.lireSmbSynology?.();
            if (smb === 0 || smb === 1) mesures.nas_smb = smb;
          } catch { /* Indisponible : valeur inconnue, pas une fausse alerte d'état. */ }
        }
        Object.assign(mesures, await relevesAppareils);
        const [cameraIndisponible, etatImprimante] = await Promise.all([camera, imprimante]);
        if (typeof cameraIndisponible === 'boolean') anomalies.camera = cameraIndisponible;
        if (typeof etatImprimante === 'string') anomalies.imprimante = ['off', 'unavailable', 'error'].includes(etatImprimante);
        mesures.appareilsNotifications = anomalies;
        // Processeur de chaque conteneur (historique de 24 h) : la source déjà utilisée par les widgets de conteneurs.
        if (envSources.DOCKER_SOCKET && privees?.lire) {
          try { mesures.cpuConteneurs = cpuConteneursDepuis(await privees.lire('conteneurs')); }
          catch { /* Proxy Docker indisponible : pas de point pour ce relevé. */ }
        }
        mesures.journalSources = {
          lectures: await lectures, conteneurs: mesures.dockerEtats,
        };
        await activite;
        sain = [mesures.cpu, mesures.memoire].every((v) => Number.isFinite(v) && v >= 0 && v <= 100);
        return mesures;
      },
    });
    signature = prochaine;
  }

  function ouvrirLecture() {
    if (!actif || !moteur) throw new Error('Supervision indisponible');
    lecteur ??= new DatabaseSync(fichier, { readOnly: true });
    return lecteur;
  }

  function relever() {
    if (!demarre || fermeture) return Promise.resolve();
    const executer = async () => {
      try {
        sain = false;
        configurer();
        await moteur.relever();
        if (sain) ecrireDate(heartbeat, 'date', horloge());
      } catch { avertir(); }
    };
    enCours ??= executer().finally(() => {
      enCours = null;
      if (demarre) {
        clearTimeout(minuteur);
        minuteur = setTimeout(relever, PAS - horloge() % PAS);
        minuteur.unref();
      }
    });
    return enCours;
  }

  return {
    importerNotificationsAtelier(evenements) {
      if (!Array.isArray(evenements) || !evenements.length) return;
      try { avecCentre((centre) => centre.importerAnycubic(evenements, horloge(), configuration())); }
      catch { avertir(); }
    },
    demarrer() {
      if (demarre || fermeture || !actif) return;
      if (!collecter || ECRIVAINS.has(fichier)) { avertir(); return; }
      ECRIVAINS.add(fichier);
      demarre = true;
      relever();
    },
    relever,
    notifierModule(id, type, detail = null) {
      if (!demarre || fermeture) return false;
      try { configurer(); return moteur?.notifierModule(id, type, detail) ?? false; } catch { avertir(); return false; }
    },
    arreter() {
      if (!demarre) return fermeture ?? Promise.resolve();
      demarre = false;
      clearTimeout(minuteur);
      fermeture = Promise.resolve(enCours).then(() => {
        try {
          lecteur?.close();
        } finally {
          try { moteur?.fermer(); } finally { ECRIVAINS.delete(fichier); }
        }
      });
      return fermeture;
    },
    async lire(mesure, fenetre) {
      if (mesure === 'anomalies') return presenterAnomalies(lireAnomalies(ouvrirLecture(), horloge()), await lireInfosDisques(racineSys));
      if (mesure === 'conteneurs-cpu') return lireCpuConteneurs(ouvrirLecture(), horloge());
      const disques = mesure === 'disques' || mesure === 'temperatures' ? await lireInfosDisques(racineSys) : [];
      const donnees = lireCourbe(ouvrirLecture(), mesure, fenetre, horloge(), disques);
      if (mesure === 'reseau') donnees.interface = interfaceReseauValide(env.SUPERVISION_INTERFACE);
      return donnees;
    },
    noterDiscord(db, { type, variante, gravite, date }) {
      const choix = actif ? acheminement(type, gravite, date) : null;
      // Le sort (salon ou raison) accompagne l’entrée de l’historique ajoutée juste avant.
      try { creerCentreNotifications(db).noterDiscord(type, date, sortDiscord(choix)); } catch { avertir(); }
      if (!choix?.alias) return false;
      // Un nouvel appareil est une information : une ligne du journal d’activité (sans nom ni adresse) plutôt qu’un message isolé.
      if (type === 'nouvel-appareil' && variante !== 'test' && choix.alias.endsWith('-logs')) {
        return noterJournal(db, 'nouvel-appareil', date);
      }
      mettreEnFileNotification(db, type, date, texteNotification(type, variante, gravite), gravite);
      return true;
    },
    lireCentre() {
      const date = horloge();
      return { entrees: avecCentre((centre) => presenterNotifications(centre.lire(date), configuration(), date)) };
    },
    // Même règle que le volet : entrées du centre non lues (les masquées n’y figurent pas).
    // App Notifications : historique complet des 7 jours, pauses en cours, lecture et effacement groupés.
    lireHistorique() {
      const date = horloge();
      return { entrees: avecCentre((centre) => centre.historique(date)), pauses: this.pauses(date), retention: RETENTION_CENTRE };
    },
    marquerLues(ids) { avecCentre((centre) => centre.marquerSelection(ids)); },
    effacerHistorique(ids) { avecCentre((centre) => centre.effacerSelection(ids)); },
    pauses(date = horloge()) {
      return [...lirePauses()].filter(([, jusqua]) => jusqua > date).map(([source, jusqua]) => ({ source, jusqua }))
        .sort((a, b) => a.source.localeCompare(b.source));
    },
    // Renvoie l’échéance, ou null si la source ne peut pas être mise en pause ou si la durée est refusée.
    mettreEnPause(source, duree, date = horloge()) {
      if (typeof source !== 'string' || !Object.hasOwn(SOURCES_NOTIFICATIONS, source) || source === 'securite' || source === SOURCE_ANYCUBIC) return null;
      const jusqua = echeancePause(duree, date);
      if (jusqua === null) return null;
      avecBase((db) => {
        db.exec('CREATE TABLE IF NOT EXISTS pauses_notifications (source TEXT PRIMARY KEY, jusqua INTEGER NOT NULL) STRICT');
        db.prepare('DELETE FROM pauses_notifications WHERE jusqua <= ?').run(date);
        db.prepare('INSERT OR REPLACE INTO pauses_notifications (source, jusqua) VALUES (?, ?)').run(source, jusqua);
      });
      lirePauses().set(source, jusqua);
      return { source, jusqua };
    },
    reprendre(source) {
      if (typeof source !== 'string' || !lirePauses().has(source)) return false;
      avecBase((db) => {
        db.exec('CREATE TABLE IF NOT EXISTS pauses_notifications (source TEXT PRIMARY KEY, jusqua INTEGER NOT NULL) STRICT');
        db.prepare('DELETE FROM pauses_notifications WHERE source = ?').run(source);
      });
      lirePauses().delete(source);
      return true;
    },
    compterNonLues() {
      return this.lireCentre().entrees.filter((entree) => entree.centre !== false && !entree.lu).length;
    },
    modifierCentre(action, cible) {
      avecCentre((centre) => {
        if (action === 'lire') return centre.marquer(cible);
        if (Array.isArray(cible)) return centre.effacerSelection(cible);
        return centre.effacer(cible);
      });
    },
    // `detail` : détail fermé « appareil|navigateur|lieu|méthode » (voir server/prive/alertes-securite.js), jamais une adresse.
    notifierConnexion(quoi, detail) {
      const type = quoi === 'ok' ? 'connexion' : quoi === 'refus' ? 'refus' : 'blocage';
      const date = horloge(), gravite = graviteNotification(type, 'incident');
      const choix = acheminement(type, gravite, date);
      // L’historique garde tout (règle commune avec l’app Notifications) : une entrée coupée du Centre y est masquée.
      if (type === 'connexion' || date - (derniereSecurite.get(type) ?? -Infinity) >= 60_000) {
        derniereSecurite.set(type, date);
        try { avecCentre((centre) => centre.ajouter({ type, variante: 'incident', gravite, date, banniere: choix.banniere, masquee: !entreeAuCentre(choix) })); }
        catch { avertir(); }
      }
      const reglages = configuration();
      const discord = quoi === 'ok' ? reglages.notifications?.connexion : reglages.notifications?.echecs;
      if (!choix.active || enSilence(reglages, date, gravite) || reglages.alertesPortail?.discord === false ||
          (reglages.alertesPortail?.themes?.securite?.discord ?? discord) === false) return;
      if (quoi === 'ok' && choix.alias?.endsWith('-logs')) {
        // Une connexion réussie est une ligne du journal, sans adresse ni identifiant.
        try { avecBase((base) => noterJournal(base, 'connexion-admin', date)); } catch { avertir(); }
        return;
      }
      const texte = { ok: 'Connexion réussie', refus: 'Connexion refusée', blocage: 'Accès bloqué (trop de tentatives)' }[quoi];
      const dateLocale = new Date(date).toLocaleString('fr-FR', { timeZone: fuseauRegional(reglages) });
      // Hors du portail : appareil estimé, lieu approximatif et méthode seulement. L’adresse reste dans le journal privé.
      const precision = texteDetailConnexion(detail);
      const message = `Serveur : ${texte}${precision ? ' · ' + precision : ''} (${dateLocale})`;
      if (choix.alias) {
        const cle = 'discord-' + type;
        if (date - (derniereSecurite.get(cle) ?? -Infinity) < 60_000) return;
        derniereSecurite.set(cle, date);
        void envoyer(choix.alias, message);
      } else if (discord && !Object.hasOwn(destinations, type === 'connexion' ? 'nexus-logs' : 'nexus')) {
        notifieur?.envoyer(message, { priorite: quoi === 'ok' ? 'succes' : 'refus' });
      }
    },
    // Alerte immédiate de sécurité (nouvel appareil, échecs rapprochés, alertes réduites) : toujours au Centre (masquée
    // si celui-ci est coupé), et sur Discord par défaut si un canal existe, au plus une fois par minute et par type.
    // Le texte vient d’une table fermée et d’un détail validé : jamais d’adresse IP ni de nom de compte.
    alerterSecurite(type, detail = null) {
      if (!['connexion-nouvel-appareil', 'echecs-rapproches', 'alertes-reduites'].includes(type)) return false;
      const date = horloge(), gravite = graviteNotification(type, 'incident');
      const choix = acheminement(type, gravite, date);
      const valide = detailNotification(type, 'incident', detail);
      try { avecCentre((centre) => centre.ajouter({ type, variante: 'incident', gravite, date, banniere: choix.banniere, detail: valide, masquee: !entreeAuCentre(choix) })); }
      catch { avertir(); }
      const reglages = configuration();
      if (!choix.active || enSilence(reglages, date, gravite) || reglages.alertesPortail?.discord === false ||
          reglages.alertesPortail?.themes?.securite?.discord === false) return true;
      const cle = 'discord-' + type;
      if (date - (derniereSecurite.get(cle) ?? -Infinity) < 60_000) return true;
      const dateLocale = new Date(date).toLocaleString('fr-FR', { timeZone: fuseauRegional(reglages) });
      const message = `Serveur : ${texteNotification(type, 'incident', gravite, valide)} (${dateLocale})`;
      if (choix.alias) { derniereSecurite.set(cle, date); void envoyer(choix.alias, message); }
      else if (notifieur?.disponible) { derniereSecurite.set(cle, date); notifieur.envoyer(message, { priorite: 'securite' }); }
      return true;
    },
    // Bilan à la demande : au plus un par minute et par moment, et seulement quand la supervision tourne.
    async bilanMaintenant(moment) {
      if (moment !== 'matin' && moment !== 'soir') return { statut: 400 };
      if (!demarre || !moteur) return { statut: 503 };
      const date = horloge();
      if (date - (dernierBilanManuel.get(moment) ?? -Infinity) < 60_000) return { statut: 429 };
      dernierBilanManuel.set(moment, date);
      try {
        const { discord } = await moteur.bilanMaintenant(moment);
        return { statut: 200, discord };
      } catch { return { statut: 503 }; }
    },
    notifications() {
      let enAttente = 0;
      if (demarre && moteur) enAttente = ouvrirLecture().prepare('SELECT count(*) AS n FROM envois WHERE livre IS NULL').get().n;
      const types = typesDisponibles();
      return {
        disponible: Boolean(demarre && moteur), alias: Object.keys(destinations).sort(), dernierEnvoi, enAttente,
        themes: decrireThemesNotifications(), sources: decrireSourcesNotifications(types), applications: decrireApplicationsNotifications(types),
        discordSecurite: Boolean(notifieur?.disponible),
        salonsConnus: Object.keys(destinations),
        familles: Object.entries(FAMILLES_SUPERVISION).map(([id, libelle]) => ({ id, libelle, disponible: DISPONIBLES.has(id) })),
      };
    },
  };
}
