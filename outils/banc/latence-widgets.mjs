// Banc de latence des sources de widgets, sur données et délais FICTIFS.
// Il mesure le cache partagé (`cacheSource`) pour chaque source, sans réseau :
// - premier rendu à froid (aucun relevé) ;
// - premier rendu après expiration, avant le correctif (ancien cache bloquant) ;
// - premier rendu après expiration, après le correctif (dernier relevé servi, renouvellement en fond).
// Le temps simulé avance du délai de la source quand une collecte est libérée ; il ne mesure pas le CPU.
//
// Usage : node outils/banc/latence-widgets.mjs [--json]

import { cacheSource } from '../../server/sources/commun.js';

export const PROFILS = [
  { source: 'Supervision (Docker)', delai: 90, duree: 5_000 },
  { source: 'Docker · conteneurs', delai: 140, duree: 5_000 },
  { source: 'Synology (DSM)', delai: 850, duree: 15_000 },
  { source: 'Freebox', delai: 320, duree: 30_000 },
  { source: 'Sonarr', delai: 380, duree: 30_000 },
  { source: 'Radarr', delai: 360, duree: 30_000 },
  { source: 'Plex', delai: 250, duree: 5_000 },
  { source: 'Tautulli', delai: 300, duree: 30_000 },
  { source: 'qBittorrent', delai: 210, duree: 30_000 },
  { source: 'HP DeskJet', delai: 900, duree: 30_000 },
  { source: 'Météo', delai: 420, duree: 600_000 },
  { source: 'Enedis', delai: 60, duree: 900_000 },
  { source: 'Hue', delai: 180, duree: 5_000 },
  { source: 'AiDot', delai: 520, duree: 5_000 },
  { source: 'Actualités', delai: 340, duree: 120_000 },
  { source: 'Calendrier (3 services)', delai: 700, duree: 300_000 },
];

function horlogeFactice() {
  let temps = 0;
  return { lire: () => temps, avancer: (ms) => { temps += ms; } };
}

function collecte(profil, h) {
  let liberer;
  return {
    charger() {
      return new Promise((resoudre) => {
        liberer = () => { h.avancer(profil.delai); resoudre({ releve: true }); };
      });
    },
    liberer: () => liberer?.(),
  };
}

const laisserDemarrer = () => new Promise((resoudre) => setImmediate(resoudre));

async function attendre(lecture, c) {
  let terminee = false;
  lecture.then(() => { terminee = true; }, () => { terminee = true; });
  await laisserDemarrer();
  if (terminee) return 0;
  const avant = c.h.lire();
  c.liberer();
  await lecture.catch(() => {});
  return c.h.lire() - avant;
}

async function mesurerSource(profil, enFond, { expire = false, ageMax } = {}) {
  const h = horlogeFactice();
  const c = { charger: null, liberer: null, h };
  const source = collecte(profil, h);
  c.charger = source.charger;
  c.liberer = source.liberer;
  const lire = cacheSource(c.charger, null, {
    duree: profil.duree, enFond, ...(ageMax === undefined ? {} : { ageMax }), horloge: h.lire,
  });
  const froid = await attendre(lire(), c);
  if (!expire) return { froid, apres: null };
  h.avancer(profil.duree + 1);
  const apres = await attendre(lire(), c);
  c.liberer();                        // termine le renouvellement de fond éventuel
  await laisserDemarrer();
  return { froid, apres };
}

export async function mesurer() {
  const lignes = [];
  for (const profil of PROFILS) {
    const froid = (await mesurerSource(profil, false)).froid;
    const avant = (await mesurerSource(profil, false, { expire: true, ageMax: Infinity })).apres;
    const apres = (await mesurerSource(profil, true, { expire: true, ageMax: profil.duree + 600_000 })).apres;
    lignes.push({ ...profil, froid, expireAvant: avant, expireApres: apres });
  }
  return lignes;
}

function tableau(lignes) {
  const entete = '| Source | Délai simulé | Premier rendu à froid | Après expiration, avant | Après expiration, après |';
  const sep = '| --- | ---: | ---: | ---: | ---: |';
  const corps = lignes.map((l) => `| ${l.source} | ${l.delai} ms | ${l.froid} ms | ${l.expireAvant} ms | ${l.expireApres} ms |`);
  return [entete, sep, ...corps].join('\n');
}

export function synthese(lignes) {
  const max = Math.max(...lignes.map((l) => l.delai));
  const somme = lignes.reduce((n, l) => n + l.delai, 0);
  const bloquants = lignes.filter((l) => l.expireAvant >= 250).length;
  return { max, somme, bloquants, total: lignes.length };
}

if (import.meta.url === `file://${process.argv[1]}`) {
  const lignes = await mesurer();
  if (process.argv.includes('--json')) console.log(JSON.stringify({ lignes, ...synthese(lignes) }, null, 2));
  else {
    console.log(tableau(lignes));
    const s = synthese(lignes);
    console.log(`\n${s.bloquants}/${s.total} sources attendaient plus de 250 ms après expiration. ` +
      `Écran complet, premier chargement à froid : ${s.max} ms (parallèle). Somme des attentes bloquantes après expiration : ${s.somme} ms.`);
  }
}
