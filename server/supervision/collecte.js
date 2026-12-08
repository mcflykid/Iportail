import { open, readdir, statfs } from 'node:fs/promises';
import { readFileSync, renameSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { lireInfosDisques, NOM_DISQUE_PHYSIQUE, MAX_DISQUES_SUPERVISION } from '../sources/disques.js';
import { lireTemperatureCpuHwmon } from './hwmon.js';

const LIMITE = 65_536;
const VOLUMES = new Set(['systeme', 'data', 'home']);

async function lireTexte(chemin) {
  try {
    const fichier = await open(chemin, 'r');
    try {
      const tampon = Buffer.alloc(LIMITE + 1);
      let taille = 0;
      while (taille < tampon.length) {
        const { bytesRead } = await fichier.read(tampon, taille, tampon.length - taille);
        if (!bytesRead) return tampon.toString('utf8', 0, taille);
        taille += bytesRead;
      }
    } finally {
      await fichier.close();
    }
  } catch { /* Une lecture indisponible devient une mesure inconnue. */ }
  return '';
}

function compteur(texte) {
  return typeof texte === 'string' && /^\d{1,20}$/.test(texte) ? BigInt(texte) : null;
}

function decimal(texte) {
  return typeof texte === 'string' && /^-?\d+(?:\.\d+)?$/.test(texte) && Number.isFinite(Number(texte))
    ? Number(texte) : null;
}

function arrondir(valeur) {
  return Math.round(valeur * 100) / 100;
}

function lireCpu(texte) {
  const champs = texte.split('\n', 1)[0].trim().split(/\s+/);
  if (champs.shift() !== 'cpu') return null;
  const temps = champs.slice(0, 8).map(compteur);
  if (temps.length !== 8 || temps.includes(null)) return null;
  return { total: temps.reduce((a, b) => a + b, 0n), repos: temps[3] + temps[4] };
}

function lireMemoire(texte) {
  const total = decimal(/^MemTotal:\s+(\d+) kB$/m.exec(texte)?.[1]);
  const disponible = decimal(/^MemAvailable:\s+(\d+) kB$/m.exec(texte)?.[1]);
  return total > 0 && disponible !== null && disponible >= 0 && disponible <= total
    ? arrondir(100 * (total - disponible) / total) : null;
}

function lireReseau(texte, interfaceReseau) {
  const ligne = texte.split('\n').find((l) => l.includes(':') && l.split(':', 1)[0].trim() === interfaceReseau);
  const champs = ligne?.split(':')[1].trim().split(/\s+/) ?? [];
  return { reception: compteur(champs[0]), emission: compteur(champs[8]) };
}

const disqueAbsent = { lecture: null, ecriture: null };

function lireCompteursDisques(texte, cibles) {
  const compteurs = new Map();
  for (const ligne of texte.split('\n')) {
    const champs = ligne.trim().split(/\s+/);
    if (cibles.has(champs[2])) compteurs.set(champs[2], { lecture: compteur(champs[5]), ecriture: compteur(champs[9]) });
  }
  return compteurs;
}

function lireRaid(texte, degrades) {
  const bloc = /^md0[ \t]*:[^\n]*(?:\n[ \t]+[^\n]*)*/m.exec(texte)?.[0];
  const progression = decimal(/\b(?:reshape|recovery|resync|check|repair)\s*=\s*(\d+(?:\.\d+)?)%/.exec(bloc ?? '')?.[1]);
  const membres = decimal(degrades.trim());
  const compte = /\[(\d{1,3})\/(\d{1,3})\]/.exec(bloc ?? '');
  const actifs = compte ? Number(compte[2]) : null;
  const attendus = compte ? Number(compte[1]) : null;
  const manquants = Number.isInteger(membres) && membres >= 0 && membres <= 128 ? membres
    : actifs !== null && attendus >= actifs && attendus <= 128 ? attendus - actifs : null;
  const detail = {};
  if (bloc && manquants !== null && attendus !== null) {
    const enConversion = /\breshape\s*=/.test(bloc);
    // Saine = active et complète, quels que soient le niveau et le nombre de membres.
    const nominal = /^md0[ \t]*:[ \t]+active(?:-idle)?(?:[ \t]+\(auto-read-only\))?[ \t]+raid\d/.test(bloc) && manquants === 0;
    // Pendant la conversion d’un RAID 6, un membre manquant reste toléré.
    const toleres = /^md0\b.*\braid6\b/.test(bloc) ? 1 : 0;
    detail.raidAnomalie = Number(enConversion ? manquants > toleres : !nominal);
    if (enConversion || nominal && progression === null) detail.raidConversion = Number(enConversion);
  }
  return {
    raidDegrades: manquants,
    raidReconstruction: progression !== null && progression <= 100 ? progression : null,
    ...detail,
  };
}

// L'option « mesures de l'hôte » monte /sys/block sans /proc/mdstat : les grappes md s'y décrivent elles-mêmes (#815).
// null = /sys/block illisible ; grappes = 0 = aucune grappe sur la machine.
export async function lireRaidSysfs(racineSys) {
  if (!racineSys) return null;
  const noms = await readdir(join(racineSys, 'block')).catch(() => null);
  if (!noms) return null;
  const grappes = await Promise.all(noms.filter((n) => /^md\d{1,3}$/.test(n)).slice(0, 16).map(async (nom) => {
    const [niveau, degrades, action, avancement] = await Promise.all(['level', 'degraded', 'sync_action', 'sync_completed']
      .map(async (a) => (await lireTexte(join(racineSys, 'block', nom, 'md', a))).trim()));
    // RAID 0 et linéaire n'ont pas d'attribut « degraded » : en service, aucun membre ne peut leur manquer.
    const manquants = degrades === '' && /^(?:raid0|linear)$/.test(niveau) ? 0 : decimal(degrades);
    const [, fait, total] = /^(\d{1,20}) \/ (\d{1,20})$/.exec(avancement) ?? [];
    const reconstruit = /^(?:resync|recover|reshape)$/.test(action) && Number(total) > 0 && Number(fait) <= Number(total);
    return { manquants: Number.isInteger(manquants) && manquants >= 0 && manquants <= 128 ? manquants : null,
      reconstruction: reconstruit ? arrondir(100 * Number(fait) / Number(total)) : null };
  }));
  const connus = grappes.map((g) => g.manquants).filter((n) => n !== null);
  const manquants = connus.reduce((a, b) => a + b, 0);
  return {
    grappes: grappes.length,
    // Une grappe illisible interdit d'annoncer l'ensemble sain.
    raidDegrades: manquants > 0 || connus.length && connus.length === grappes.length ? Math.min(128, manquants) : null,
    raidReconstruction: grappes.find((g) => g.reconstruction !== null)?.reconstruction ?? null,
  };
}

function ecart(ancien, nouveau) {
  return ancien !== null && nouveau !== null && nouveau >= ancien ? Number(nouveau - ancien) : null;
}

function cpuDepuis(ancien, nouveau) {
  if (!ancien || !nouveau) return null;
  const total = ecart(ancien.total, nouveau.total);
  const repos = ecart(ancien.repos, nouveau.repos);
  return total > 0 && repos !== null && repos <= total ? arrondir(100 * (total - repos) / total) : null;
}

function debit(ancien, nouveau, secondes, unite = 1) {
  if (!(secondes > 0)) return null;
  const delta = ecart(ancien, nouveau);
  return delta === null ? null : arrondir(delta * unite / secondes);
}

async function occupation(chemin, mesurerVolume) {
  try {
    const { blocks, bfree, bavail } = await mesurerVolume(chemin, { bigint: true });
    if (blocks <= 0n || bfree > blocks || bavail < 0n || bavail > bfree) return null;
    const utilise = blocks - bfree;
    return utilise + bavail > 0n ? arrondir(100 * Number(utilise) / Number(utilise + bavail)) : null;
  } catch {
    return null;
  }
}

// Le panneau privé utilise seulement les points de mesure déjà prévus par la supervision.
export async function lireCapacitesVolumes(racine, mesurer = statfs) {
  const volumes = await Promise.all([...VOLUMES].map(async (id) => {
    try {
      const { blocks, bsize, bfree, bavail } = await mesurer(join(racine, 'volumes', id), { bigint: true });
      if (blocks <= 0n || bsize <= 0n || bfree > blocks || bavail < 0n || bavail > bfree) return null;
      const utilise = Number((blocks - bfree) * bsize), libre = Number(bavail * bsize);
      return Number.isSafeInteger(utilise + libre) && utilise + libre > 0 ? { id, utilise, libre } : null;
    } catch { return null; } // Point de mesure indisponible.
  }));
  return volumes.filter(Boolean);
}

// Les compteurs du relevé précédent sont gardés dans un petit fichier : un redémarrage du portail (mise à jour) ne laisse plus de trous
// dans les courbes CPU, réseau et disques. Un fichier absent, illisible ou trop vieux (> 20 min) est ignoré.
const enChaine = (v) => (v === null || v === undefined ? null : String(v));
const enBigInt = (v) => (typeof v === 'string' && /^\d{1,20}$/.test(v) ? BigInt(v) : null);
function lireEtat(fichier) {
  try {
    const e = JSON.parse(readFileSync(fichier, 'utf8'));
    const age = Date.now() - e.maintenant;
    if (!(age >= 0 && age <= 20 * 60_000)) return undefined;
    return { maintenant: e.maintenant, duree: e.duree,
      cpu: e.cpu ? { total: enBigInt(e.cpu.total), repos: enBigInt(e.cpu.repos) } : null,
      reseau: { reception: enBigInt(e.reseau?.reception), emission: enBigInt(e.reseau?.emission) },
      disque: { lecture: enBigInt(e.disque?.lecture), ecriture: enBigInt(e.disque?.ecriture) },
      disques: Object.fromEntries(Object.entries(e.disques ?? {}).filter(([dev]) => NOM_DISQUE_PHYSIQUE.test(dev))
        .slice(0, MAX_DISQUES_SUPERVISION).map(([dev, d]) =>
          [dev, { lecture: enBigInt(d?.lecture), ecriture: enBigInt(d?.ecriture) }])) };
  } catch { return undefined; }
}
function ecrireEtat(fichier, c) {
  try {
    const temporaire = fichier + '.tmp';
    writeFileSync(temporaire, JSON.stringify({ maintenant: c.maintenant, duree: c.duree,
      cpu: c.cpu ? { total: enChaine(c.cpu.total), repos: enChaine(c.cpu.repos) } : null,
      reseau: { reception: enChaine(c.reseau.reception), emission: enChaine(c.reseau.emission) },
      disque: { lecture: enChaine(c.disque.lecture), ecriture: enChaine(c.disque.ecriture) },
      disques: Object.fromEntries(Object.entries(c.disques).map(([dev, d]) =>
        [dev, { lecture: enChaine(d.lecture), ecriture: enChaine(d.ecriture) }])) }), { mode: 0o600 });
    renameSync(temporaire, fichier);
  } catch { /* le relevé ne doit jamais échouer pour cela */ }
}

export function creerCollecteur({ racine, racineSys, interfaceReseau, disque, volume, mesurerVolume = statfs, fichierEtat = null }) {
  let precedent = fichierEtat ? lireEtat(fichierEtat) : undefined;
  const lire = (chemin) => lireTexte(join(racine, chemin));

  return async function collecter(maintenant) {
    const [stat, meminfo, reseau, diskstats, uptime, mdstat, degrades, temperature, utilise, infosDisques] = await Promise.all([
      lire('proc/stat'), lire('proc/meminfo'), lire('proc/net/dev'), lire('proc/diskstats'), lire('proc/uptime'),
      lire('proc/mdstat'), lire('sys/raid/degraded'), lire('sys/temperature'),
      VOLUMES.has(volume) ? occupation(join(racine, 'volumes', volume), mesurerVolume) : null,
      lireInfosDisques(racineSys, { seuils: true }),
    ]);
    const compteurs = lireCompteursDisques(diskstats, new Set([disque, ...infosDisques.map(({ dev }) => dev)]));
    const courant = {
      maintenant, duree: decimal(uptime.trim().split(/\s+/, 1)[0]), cpu: lireCpu(stat),
      reseau: lireReseau(reseau, interfaceReseau), disque: compteurs.get(disque) ?? disqueAbsent,
      disques: Object.fromEntries(infosDisques.flatMap(({ dev }) => compteurs.has(dev) ? [[dev, compteurs.get(dev)]] : [])),
    };
    const secondes = precedent && maintenant > precedent.maintenant &&
      courant.duree !== null && precedent.duree !== null ? courant.duree - precedent.duree : 0;
    const degres = decimal(temperature.trim());
    const temperatureCpu = degres !== null && degres >= -40_000 && degres <= 150_000
      ? degres / 1000 : await lireTemperatureCpuHwmon(racineSys);
    const mesures = {
      cpu: secondes > 0 ? cpuDepuis(precedent.cpu, courant.cpu) : null,
      memoire: lireMemoire(meminfo),
      reception: debit(precedent?.reseau.reception ?? null, courant.reseau.reception, secondes),
      emission: debit(precedent?.reseau.emission ?? null, courant.reseau.emission, secondes),
      disqueLecture: debit(precedent?.disque.lecture ?? null, courant.disque.lecture, secondes, 512),
      disqueEcriture: debit(precedent?.disque.ecriture ?? null, courant.disque.ecriture, secondes, 512),
      temperature: temperatureCpu,
      volume: utilise,
      ...lireRaid(mdstat, degrades),
    };
    if (mesures.raidDegrades === null) {
      const { grappes, ...raid } = await lireRaidSysfs(racineSys) ?? {};
      if (grappes) Object.assign(mesures, raid);
    }
    for (const { dev, temperature, seuil } of infosDisques) {
      const avant = precedent?.disques[dev] ?? disqueAbsent;
      const apres = courant.disques[dev] ?? disqueAbsent;
      mesures['dl_' + dev] = debit(avant.lecture, apres.lecture, secondes, 512);
      mesures['de_' + dev] = debit(avant.ecriture, apres.ecriture, secondes, 512);
      mesures['t_' + dev] = temperature;
      if (seuil !== null) mesures['seuil_' + dev] = seuil;
    }
    precedent = courant;
    if (fichierEtat) ecrireEtat(fichierEtat, courant);
    return mesures;
  };
}
