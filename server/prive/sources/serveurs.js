import { readFile, readdir } from 'node:fs/promises';
import { cacheSource } from '../../sources/commun.js';
import { join } from 'node:path';
import { creerCollecteur, lireCapacitesVolumes, lireRaidSysfs } from '../../supervision/collecte.js';
import { texteAppareil } from './appareils-riches.js';
import { etatThermique as statutThermique, lireInfosDisques } from '../../sources/disques.js';
import { CADENCES } from '../../../web/public/cadences-sources.js';
import { CHEMIN_STOCKAGE_DSM, mesuresSynology, lireDisquesSynology, disquesInternesSynology, numeroBaieSynology, etatSmartSynology } from '../../supervision/synology.js';

import { lireDsmOptionnel, lireComplementsDsm, lireAttributsSmart, sectionsSanteDsm, mesureDsm } from './synology-sante.js';

const NOMS = { nexus: 'Serveur', synology: 'Synology', freebox: 'Freebox' };
const nombre = (v) => (typeof v === 'string' && /^-?\d+(?:\.\d+)?$/.test(v) ? Number(v) : Number.isFinite(v) ? v : null);
const lire = (racine, f) => readFile(join(racine, f), 'utf8').catch(() => '');
const ligne = (libelle, valeur, unite, etat) => ({ libelle, valeur: valeur ?? null, ...(unite ? { unite } : {}), ...(etat ? { etat } : {}) });
const section = (titre, mesures) => ({ titre, mesures });
const pourcentage = (partie, total) => Number.isFinite(partie) && total > 0 && partie >= 0 && partie <= total ? Math.round(partie / total * 10000) / 100 : null;
const demarrage = (duree, date) => Number.isFinite(duree) && duree >= 0 && date > duree * 1000 ? date - duree * 1000 : null;
const raid = (etat, reconstruction) => etat === 1 ? ligne('RAID', 'Dégradé', null, 'erreur')
  : reconstruction ? ligne('RAID', 'Reconstruction', null, 'attention')
    : ligne('RAID', etat === 0 ? 'Normal' : null, null, etat === 0 ? 'ok' : 'inconnu');

export function demoServeur(machine) {
  if (machine === 'freebox') return { demo: true, nom: NOMS.freebox,
    mesures: [ligne('Débit ↓', 2_800_000, 'o/s'), ligne('Débit ↑', 82_000, 'o/s'),
      ligne('Démarrage', Date.now() - 36_000_000, 'date'), ligne('Manqués', 2, null, 'ok')],
    sections: [section('Températures', [['CP maître', 55], ['CP esclave', 52], ['CPU AP', 47], ['Boîtier', 37]]
      .map(([nom, v]) => ligne(nom, v, '°C', 'ok'))),
      section('Ventilation', [ligne('Ventilo 1', 950, 'tr/min')]),
      section('Disque', [ligne('Libre', 62, '%'), ligne('État', 'Normal', null, 'ok')])],
    disques: [{ position: 1, modele: '', temperature: 39, etat: 'ok' }] };
  const dateReleve = Date.now();
  return { demo: true, dateReleve, nom: NOMS[machine], mesures: [
    ligne('Processeur', 25, '%'), ligne('Charge 5m', 0.34), ligne('RAM', 48, '%'),
    ligne(machine === 'synology' ? 'Temp. NAS' : 'Temp.', 41, '°C', 'ok'),
    ligne('Démarrage', dateReleve - 2 * 86_400_000, 'date'), raid(0, false),
  ], sections: [section('Espace disque', [ligne('Occupation', 52, '%')])],
    ...(machine === 'synology' ? { volumes: [{ position: 1, etat: 'ok', total: 4e12, utilise: 2.08e12, libre: 1.92e12 }], disquesDisponibles: true } : {}),
  disques: [{ position: 1, modele: 'Disque de démonstration', temperature: 32, etat: 'ok' }] };
}

const NOMS_VOLUMES_NEXUS = { systeme: 'Configuration', data: 'Données', home: 'Dossiers personnels' };

async function lireVentilationNexus(racineSys) {
  if (!racineSys) return [];
  const racine = join(racineSys, 'class/hwmon');
  const puces = (await readdir(racine).catch(() => [])).filter((nom) => /^hwmon\d{1,4}$/.test(nom)).sort().slice(0, 16);
  const releves = await Promise.all(puces.map(async (puce) => {
    const chemin = join(racine, puce);
    const fichiers = (await readdir(chemin).catch(() => [])).filter((nom) => /^fan[1-9]\d?_input$/.test(nom))
      .sort((a, b) => a.localeCompare(b, 'fr', { numeric: true })).slice(0, 8);
    return Promise.all(fichiers.map(async (f) => nombre((await lire(chemin, f)).trim())));
  }));
  return releves.flat().flatMap((rpm, i) => Number.isInteger(rpm) && rpm >= 0 && rpm <= 100_000
    ? [ligne('Ventilo ' + (i + 1), rpm, 'tr/min')] : []).slice(0, 12);
}

export function creerCarteNexus(env, horloge = Date.now) {
  const racine = env.SUPERVISION_RACINE || '/lecture/supervision';
  if (!env.SUPERVISION_RACINE && !env.DISQUES_SYS && env.SUPERVISION_ACTIVE !== '1') return null;
  const collecter = creerCollecteur({ racine, racineSys: env.DISQUES_SYS, interfaceReseau: env.SUPERVISION_INTERFACE });
  // La carte Machines et les courbes partagent la même paire de compteurs.
  const relever = cacheSource(async () => {
    const date = horloge();
    return { date, mesures: await collecter(date) };
  }, null, { duree: CADENCES.serveur, horloge, enFond: false });
  async function carte() {
    const [{ date, mesures }, charge, uptime, disques, volumes, ventilation] = await Promise.all([
      relever(), lire(racine, 'proc/loadavg'), lire(racine, 'proc/uptime'),
      lireInfosDisques(env.DISQUES_SYS, { seuils: true }), lireCapacitesVolumes(racine), lireVentilationNexus(env.DISQUES_SYS),
    ]);
    const configuration = volumes.find((v) => v.id === 'systeme');
    // Ce qui manque quand une mesure reste inconnue, pour que l'app l'explique au lieu de se taire (#815).
    const sansRaid = mesures.raidDegrades === null && mesures.raidAnomalie === undefined
      ? ((await lireRaidSysfs(env.DISQUES_SYS))?.grappes === 0 ? 'aucune' : 'non-lu') : null;
    const duree = nombre(uptime.trim().split(/\s+/)[0]);
    return { demo: false, dateReleve: date, nom: texteAppareil(env.SERVEUR_NOM) ?? NOMS.nexus, manques: { raid: sansRaid, volumes: !volumes.length }, mesures: [
      ligne('Processeur', mesures.cpu, '%'), ligne('Charge 5m', nombre(charge.trim().split(/\s+/)[1])),
      ligne('RAM', mesures.memoire, '%'), ligne('Temp. CPU', mesures.temperature, '°C', statutThermique(mesures.temperature)),
      ligne('Démarrage', demarrage(duree, date), 'date'),
      raid(mesures.raidAnomalie ?? (mesures.raidDegrades === null ? null : Number(mesures.raidDegrades > 0)),
        mesures.raidReconstruction !== null && mesures.raidReconstruction !== undefined),
      ligne('En service', duree >= 0 ? duree : null, 's'), ligne('Reconst.', mesures.raidReconstruction, '%'),
    ], sections: [section('Espace disque', [ligne('Config.',
      configuration ? pourcentage(configuration.utilise, configuration.utilise + configuration.libre) : null, '%')]),
      ...(ventilation.length ? [section('Ventilation', ventilation)] : []),
      section('Réseau', [ligne('Réception', mesures.reception, 'o/s'), ligne('Émission', mesures.emission, 'o/s')])],
    volumes: volumes.map(({ id, utilise, libre }, i) => ({ position: i + 1, nom: NOMS_VOLUMES_NEXUS[id], utilise, libre, total: utilise + libre })),
    disques: disques.map((d, i) => ({ position: i + 1, appareil: d.dev, modele: d.nom === d.dev ? '' : texteAppareil(d.nom)?.slice(0, 60) ?? '',
      etat: statutThermique(d.temperature, d.seuil ?? undefined), temperature: d.temperature })) };
  }
  carte.direct = async () => {
    const { date, mesures } = await relever();
    const { cpu, memoire, temperature } = mesures;
    // Même ordre physique que lireInfosDisques dans la courbe privée.
    const disques = Object.keys(mesures).filter(cle => cle.startsWith('t_')).map(cle => {
      const dev = cle.slice(2);
      return { id: dev, temperature: mesures[cle], lecture: mesures['dl_' + dev], ecriture: mesures['de_' + dev] };
    });
    return { date, cpu, memoire, temperature, disques };
  };
  return carte;
}

// D’après home-assistant/core, intégration synology_dsm (Apache-2.0).
const DETAILS_DSM = {
  info: '/webapi/entry.cgi?api=SYNO.DSM.Info&version=2&method=getinfo',
  systeme: '/webapi/entry.cgi?api=SYNO.Core.System&version=3&method=info',
  ancien: '/webapi/entry.cgi?api=SYNO.Core.System&version=1&method=info',
  usage: '/webapi/entry.cgi?api=SYNO.Core.System.Utilization&version=1&method=get',
  stockage: CHEMIN_STOCKAGE_DSM,
};
function dureeDsm(info) {
  const brut = info?.uptime ?? info?.up_time;
  const heures = /^(\d{1,8}):([0-5]?\d):([0-5]?\d)$/.exec(brut ?? '');
  return heures ? Number(heures[1]) * 3600 + Number(heures[2]) * 60 + Number(heures[3]) : nombre(brut);
}
const BONS_VOLUMES = new Set(['normal', 'healthy', 'ready']);
const VOLUMES_DEGRADES = new Set(['degraded', 'warning', 'repairing', 'checking', 'resyncing', 'scrubbing', 'readonly']);
const VOLUMES_ERREUR = new Set(['crashed', 'critical', 'failed', 'offline', 'failing', 'faulty']);
function lireVolumes(stockage) {
  const volumes = stockage?.volumes ?? stockage?.volume_info;
  const groupes = stockage?.storagePools ?? stockage?.storage_pools ?? stockage?.pools ?? stockage?.raids;
  if (!Array.isArray(volumes)) return [];
  return volumes.slice(0, 16).flatMap((v, i) => {
    if (!v || typeof v !== 'object' || Array.isArray(v)) return [];
    const position = Number(/^volume[ _-]?(\d{1,2})$/i.exec(v?.id ?? v?.name)?.[1]) || (i + 1);
    const capacite = (v) => { const n = nombre(v); return Number.isSafeInteger(n) && n >= 0 ? n : null; };
    const total = capacite(v?.total_size ?? v?.size?.total);
    const libreBrut = capacite(v?.free_size ?? v?.size?.free);
    const occupe = capacite(v?.used_size ?? v?.size?.used ?? (total !== null && libreBrut !== null ? total - libreBrut : null));
    const utilise = total !== null && occupe !== null && occupe <= total ? occupe : null;
    const libre = utilise !== null ? total - utilise
      : total !== null && libreBrut !== null && libreBrut <= total ? libreBrut : null;
    const code = typeof v.status === 'string' ? v.status.trim().toLowerCase() : '';
    const etat = BONS_VOLUMES.has(code) ? 'ok' : VOLUMES_DEGRADES.has(code) ? 'attention' : VOLUMES_ERREUR.has(code) ? 'erreur' : 'inconnu';
    const groupe = v.id != null && Array.isArray(groupes) ? groupes.slice(0, 32).find((g) =>
      g?.deploy_path === v.id || (Array.isArray(g?.pool_child) && g.pool_child.slice(0, 32).some((c) => c?.id === v.id))) : null;
    const niveau = [v.raid_type, v.device_type, groupe?.raid_type, groupe?.device_type].find((r) =>
      typeof r === 'string' && /^(?:raid[ _-]?(?:0|1|5|6|10|f1)|shr[ _-]?2?|jbod|basic)$/i.test(r));
    const typeRaid = niveau?.toUpperCase().replace(/^RAID[ _-]?/, 'RAID ').replace(/^SHR[ _-]?2$/, 'SHR-2');
    const enCours = (s) => ['repairing', 'resyncing', 'rebuilding', 'reconstructing'].includes(s);
    const operation = enCours(code) ? v : enCours(groupe?.status ?? groupe?.raid_status) ? groupe : null;
    const progression = mesureDsm(operation?.rebuild_progress ?? operation?.repair_progress ?? operation?.progress, 0, 100);
    return [{ position, etat, total, utilise, libre, ...(typeRaid ? { raid: typeRaid } : {}),
      ...(operation ? { reconstruction: progression ?? true } : {}) }];
  });
}

async function lireDisquesCarteSynology(json, stockage) {
  const liste = lireDisquesSynology(stockage);
  const interne = new Map();
  for (const disque of disquesInternesSynology(stockage) ?? []) {
    const baie = numeroBaieSynology(disque);
    if (baie !== null && !interne.has(baie)) interne.set(baie, disque);
  }
  const disques = await Promise.all((liste ?? []).map(async (disque) => {
    const brut = interne.get(disque.position);
    const avecSeries = { ...disque, series: [brut.serial, brut.serial_number, brut.sn] };
    if (!json) return avecSeries;
    const { temperature, ...attributs } = await lireAttributsSmart(json, brut);
    const smart = Object.fromEntries(Object.entries({ etat: etatSmartSynology(brut), ...attributs }).filter(([, v]) => v !== null));
    return { ...avecSeries, temperature, ...(Object.keys(smart).length ? { smart } : {}) };
  }));
  return { stockage, disquesDisponibles: liste !== null, disques };
}

export async function lireCarteSynology(json, _env, horloge = Date.now, sensibles = [], baiesSeules = false) {
  const lire = (url, cache) => lireDsmOptionnel(json, url, cache);
  const informationEnCours = lire(DETAILS_DSM.info, CADENCES.serveur);
  const stockageEnCours = lire(DETAILS_DSM.stockage, CADENCES.rapide);
  const lireSysteme = (lireAvecDelai = lire) =>
    lireAvecDelai(DETAILS_DSM.systeme).then((rep) => rep ?? lireAvecDelai(DETAILS_DSM.ancien));
  const nom = (info) => texteAppareil(info?.model ?? info?.model_name, [...sensibles, info?.serial]) ?? NOMS.synology;
  const projeterDisques = (disques, info) => disques.map(({ modele, series, ...disque }) =>
    ({ ...disque, modele: texteAppareil(modele, [...sensibles, info?.serial, ...series]) ?? '' }));

  if (baiesSeules) {
    const [information, stockage] = await Promise.all([informationEnCours, stockageEnCours]);
    const { disquesDisponibles, disques } = await lireDisquesCarteSynology(null, stockage);
    if (disquesDisponibles && disques.length) {
      const info = information?.model || information?.model_name ? information : { ...await lireSysteme(), ...information };
      return { demo: false, nom: nom(info), disques: projeterDisques(disques, info) };
    }
    // Sans inventaire exploitable, le widget compact affiche les mesures disponibles du NAS.
  }

  // Le stockage peut avoir épuisé son délai. Le résumé de secours peut encore lire le système avec la même session.
  const lireMesures = baiesSeules ? (url) => lireDsmOptionnel((chemin) => json(chemin, 0, { nouveauDelai: true }), url) : lire;
  const [information, systeme, usage, resultatStockage, complements] = await Promise.all([
    informationEnCours,
    lireSysteme(lireMesures),
    lireMesures(DETAILS_DSM.usage),
    stockageEnCours.then((stockage) => lireDisquesCarteSynology(json, stockage)),
    baiesSeules ? {} : lireComplementsDsm(json),
  ]);
  const { stockage, disquesDisponibles, disques } = resultatStockage;
  const info = { ...systeme, ...information };
  if (!information && !systeme && !usage && !stockage) throw new Error('Synology indisponible');
  const dateReleve = horloge();
  const u = usage?.cpu ?? {}, memoire = usage?.memory ?? {};
  const t = mesureDsm(info.temperature ?? info.sys_temp, -40, 150);
  const duree = mesureDsm(dureeDsm(info));
  const chargeBrute = nombre(u['5min_load']);
  const charge = chargeBrute === null ? nombre(u.load_5min ?? usage?.load_5min) : chargeBrute / 100;
  const totalCpu = nombre(u.total_load);
  const chargeCpu = [u.user_load, u.system_load].map(nombre);
  const occupationCpu = totalCpu ?? (chargeCpu.every((n) => n !== null) ? chargeCpu[0] + chargeCpu[1] + (nombre(u.other_load) ?? 0) : null);
  const ram = nombre(memoire.real_usage ?? memoire.usage);
  let mesuresStockage = {};
  try { mesuresStockage = mesuresSynology(stockage, info); } catch { /* détail stockage indisponible */ }
  const volumes = lireVolumes(stockage);
  const sections = volumes.length ? volumes.map(({ position, etat, total, utilise, libre, raid, reconstruction }) =>
    section('Volume ' + position, [ligne('Utilisé', utilise, 'o'), ligne('Occupation', pourcentage(utilise, total), '%'),
      ligne('Libre', libre, 'o'), ligne('Capacité', total, 'o'),
      ligne('État', { ok: 'Normal', attention: 'À surveiller', erreur: 'En défaut' }[etat], null, etat),
      ligne('RAID', raid), reconstruction === true ? ligne('Reconstr.', 'En cours')
        : ligne('Reconstr.', reconstruction, '%')]))
    : [section('Espace disque', [ligne('Occupation', mesuresStockage.nas_volume, '%')])];
  sections.push(...sectionsSanteDsm(complements, systeme, usage, ligne));
  const connues = (lignes) => lignes.filter((m) => m.valeur != null);
  return { demo: false, dateReleve, nom: nom(info), mesures: connues([
    ligne('Processeur', occupationCpu >= 0 && occupationCpu <= 100 ? occupationCpu : null, '%'), ligne('Charge 5m', charge),
    ligne('RAM', ram >= 0 && ram <= 100 ? ram : null, '%'),
    ligne('Temp. NAS', t, '°C', statutThermique(t)),
    ligne('Démarrage', demarrage(duree, dateReleve), 'date'), ligne('En service', duree, 's'),
    raid(mesuresStockage.nas_raid, volumes.some((v) => v.reconstruction !== undefined)),
  ]), sections: sections.map((s) => section(s.titre, connues(s.mesures))).filter((s) => s.mesures.length),
  volumes, disquesDisponibles, disques: projeterDisques(disques, info) };
}

const SONDES_FREEBOX = { temp_cpum: 'CP maître', temp_cpus: 'CP esclave', temp_cpuap: 'CPU AP',
  temp1: 'Sonde 1', temp2: 'Sonde 2', temp3: 'Sonde 3', temp_1: 'Sonde 1', temp_2: 'Sonde 2', temp_3: 'Sonde 3' };
const ETATS_DISQUE_FREEBOX = { active: 'ok', ready: 'ok', mounted: 'ok', disabled: 'attention',
  error: 'erreur', failed: 'erreur', unavailable: 'erreur' };

function compterAppareilsFreebox(hotes) {
  if (!Array.isArray(hotes) || !hotes.every((h) => typeof h?.active === 'boolean')) return [];
  const actifs = hotes.filter((h) => h.active);
  let wifi = 0, ethernet = 0;
  for (const h of actifs) {
    const acces = [h.access, h.interface, h.access_point?.type, h.access_point?.kind, h.access_point?.name, h.switch?.name]
      .filter((v) => typeof v === 'string').join(' ');
    if (/wifi|wi-fi|wireless|wlan/i.test(acces)) wifi++;
    else if (/ethernet|filaire|netgear|gs308e/i.test(acces)) ethernet++;
  }
  const inconnus = actifs.length - wifi - ethernet;
  return [ligne('En ligne', actifs.length), ...(inconnus === 0 || wifi > 0 ? [ligne('Wi-Fi', wifi)] : []),
    ...(inconnus === 0 || ethernet > 0 ? [ligne('Ethernet', ethernet)] : []),
    ...(inconnus ? [ligne('Non classé', inconnus)] : [])];
}

// État de la ligne Freebox (API connexion, champ state), traduit pour l’Aperçu de l’app. Toute autre valeur reste inconnue.
const ETATS_CONNEXION_FREEBOX = { up: 'En ligne', down: 'Hors ligne', going_up: 'Connexion', going_down: 'Déconnexion' };

export async function lireCarteFreebox(lireFreebox, date = Date.now(), lireHotes = () => lireFreebox('hotes')) {
  // D’après home-assistant/core, intégration freebox (Apache-2.0).
  const [connexion, systeme, stockage, appels, hotes] = await Promise.all([
    ...['connexion', 'systeme', 'disques', 'appels'].map((type) => Promise.resolve().then(() => lireFreebox(type)).catch(() => null)),
    Promise.resolve().then(lireHotes).catch(() => null),
  ]);
  if (!connexion && !systeme && !stockage && appels == null && !Array.isArray(hotes)) throw new Error('Freebox indisponible');
  const valeurs = (liste, unite) => Array.isArray(liste) ? liste.slice(0, 12).map((x, i) => {
    const v = nombre(x?.value ?? x?.speed);
    const connu = unite === '°C' && Object.hasOwn(SONDES_FREEBOX, x?.id) ? SONDES_FREEBOX[x.id] : null;
    const nom = /^(?:CPU|CP maître|CP esclave|CPU AP|Processeur|Boîtier|Sonde [1-9]|Ventilo [1-9]|Commutateur|Disque)$/i.test(x?.name)
      ? x.name : null;
    const generique = (unite === '°C' ? 'Sonde ' : 'Ventilo ') + (i + 1);
    return ligne(connu ?? (nom ?? generique),
      v, unite, unite === '°C' ? statutThermique(v, 75) : undefined);
  }) : [];
  const disques = Array.isArray(stockage) ? stockage.slice(0, 8) : [];
  const partitions = disques.flatMap((d) => Array.isArray(d?.partitions) ? d.partitions.slice(0, 12) : []);
  const connus = partitions.filter((p) => nombre(p?.total_bytes) > 0 && nombre(p?.free_bytes) !== null &&
    nombre(p.free_bytes) >= 0 && nombre(p.free_bytes) <= nombre(p.total_bytes));
  const total = connus.reduce((n, p) => n + nombre(p.total_bytes), 0);
  const libre = connus.reduce((n, p) => n + nombre(p.free_bytes), 0);
  const temperatureDisque = (Array.isArray(systeme?.sensors) ? systeme.sensors : []).find((s) =>
    /^(?:temp_)?(?:hdd|disk|disque)\d*$/i.test(s?.id ?? '') && nombre(s.value) !== null);
  const degresDisque = nombre(temperatureDisque?.value);
  const duree = nombre(systeme?.uptime_val) ?? nombre(systeme?.uptime);
  const appelsConnus = Number.isSafeInteger(appels) && appels >= 0;
  // Seule une chaîne est recherchée : un objet ou un tableau ne doit jamais être converti en clé.
  const etatConnexion = typeof connexion?.state === 'string' && Object.hasOwn(ETATS_CONNEXION_FREEBOX, connexion.state)
    ? ETATS_CONNEXION_FREEBOX[connexion.state] : null;
  return { demo: false, nom: texteAppareil(systeme?.model) ?? NOMS.freebox, etatConnexion, mesures: [
    ligne('Débit ↓', nombre(connexion?.rate_down), 'o/s'), ligne('Débit ↑', nombre(connexion?.rate_up), 'o/s'),
    ligne('Démarrage', demarrage(duree, date), 'date'), ligne('Manqués', appelsConnus ? appels : null, null, appelsConnus ? 'ok' : 'inconnu'),
  ], sections: [section('Températures', valeurs(systeme?.sensors, '°C')),
    section('Ventilation', valeurs(systeme?.fans, 'tr/min')), section('Disque', [ligne('Libre', pourcentage(libre, total), '%'),
      ligne('Libre (o)', total > 0 ? libre : null, 'o'),
      ligne('Temp. HDD', degresDisque, '°C'),
      ...(Array.isArray(stockage) && !disques.length && degresDisque === null ? [ligne('État', 'Absent')] : [])]),
    section('Appareils', compterAppareilsFreebox(hotes))],
  disques: disques.map((d, i) => ({ position: i + 1, modele: '', etat: Object.hasOwn(ETATS_DISQUE_FREEBOX, d?.state) ? ETATS_DISQUE_FREEBOX[d.state] : statutThermique(nombre(d?.temperature), 45), temperature: nombre(d?.temperature) })) };
}
