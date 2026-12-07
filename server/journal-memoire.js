// Suivi de la mémoire. Un plantage « heap out of memory » ne laisse aucune explication :
// ces relevés montrent la montée et les lignes de code qui retiennent la mémoire.
// Seuls des tailles et des chemins du projet sont journalisés, jamais le contenu des données.
import { Session } from 'node:inspector/promises';
import v8 from 'node:v8';

const MO = 1024 * 1024;
const RACINE = new URL('..', import.meta.url).href;
const enMo = (octets) => Math.round(octets / MO);

export function sitesPrincipaux(profil, racine = RACINE, nombre = 5) {
  const cumul = new Map();
  (function parcourir(noeud, parent) {
    const { url, lineNumber } = noeud.callFrame;
    // Une allocation faite dans Node est attribuée à la ligne du projet qui l'a demandée.
    const site = url.startsWith(racine) ? url.slice(racine.length) + ':' + (lineNumber + 1) : parent;
    if (noeud.selfSize) cumul.set(site, (cumul.get(site) ?? 0) + noeud.selfSize);
    for (const enfant of noeud.children) parcourir(enfant, site);
  })(profil, 'node');
  return [...cumul].sort((a, b) => b[1] - a[1]).slice(0, nombre).map(([site, taille]) => site + ' ' + enMo(taille) + ' Mo');
}

// L'échantillonnage ne garde que les objets encore en mémoire, pour un coût très faible.
// IPORTAIL_PROFIL_MEMOIRE=0 le coupe : les tailles restent journalisées, sans les lignes de code.
export async function demarrerEchantillonnage(env = process.env, Inspecteur = Session) {
  if (env.IPORTAIL_PROFIL_MEMOIRE === '0') return async () => [];
  try {
    const session = new Inspecteur();
    session.connect();
    await session.post('HeapProfiler.enable');
    await session.post('HeapProfiler.startSampling', { samplingInterval: 512 * 1024 });
    return async () => sitesPrincipaux((await session.post('HeapProfiler.getSamplingProfile')).profile.head);
  } catch { return async () => []; }
}

function mesurerProcessus() {
  const { heapUsed, rss, external } = process.memoryUsage();
  return { tas: heapUsed, limite: v8.getHeapStatistics().heap_size_limit, rss, externe: external };
}

export function creerSuiviMemoire({ diagnostic, mesurer = mesurerProcessus, sites, horloge = Date.now }) {
  let dernierReleve = -Infinity, derniereAlerte = -Infinity;
  return {
    async relever() {
      const instant = horloge();
      const { tas, limite, rss, externe } = mesurer();
      const haute = tas >= limite * 0.6 && instant - derniereAlerte >= 5 * 60_000;
      if (!haute && instant - dernierReleve < 10 * 60_000) return;
      const details = { tasMo: enMo(tas), limiteMo: enMo(limite), rssMo: enMo(rss), externeMo: enMo(externe) };
      if (haute) {
        derniereAlerte = instant;
        diagnostic.memoire('memoire_haute', { ...details, sites: await sites().catch(() => []) });
      } else {
        dernierReleve = instant;
        diagnostic.memoire('memoire_releve', details);
      }
    },
  };
}

export async function surveillerMemoire(diagnostic) {
  const suivi = creerSuiviMemoire({ diagnostic, sites: await demarrerEchantillonnage() });
  const relever = () => { suivi.relever().catch(() => { /* Le suivi ne doit jamais arrêter le portail. */ }); };
  setInterval(relever, 20_000).unref();
  relever();
}
