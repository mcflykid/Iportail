import { opendir, lstat } from 'node:fs/promises';
import { join } from 'node:path';
import { creerLecteurDsm } from './synology-native.js';

const TACHE_MAX = 20;

async function sauvegardesPortail(dossier) {
  let derniere = 0, nombre = 0;
  try {
    for await (const entree of await opendir(dossier)) {
      if (++nombre > 200) return null;
      if (!entree.isFile() || !/^disposition-\d{6,16}\.json$/.test(entree.name)) continue;
      const fichier = await lstat(join(dossier, entree.name)).catch(() => null);
      if (fichier?.isFile() && fichier.size > 0) derniere = Math.max(derniere, Math.trunc(fichier.mtimeMs));
    }
    return derniere ? [{ id: 'portail', date: derniere }] : [];
  } catch { return null; }
}

function lireDateIso(valeur) {
  if (typeof valeur !== 'string' || !/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d{1,6})?(?:Z|[+-]\d{2}:\d{2})$/.test(valeur)) return null;
  return Date.parse(valeur);
}

// DSM renvoie des heures locales sans décalage UTC. Rejeter les trous du changement d’heure
// et retenir la première occurrence en cas d’heure répétée, pour éviter de rajeunir la copie.
function lireDateDsm(valeur, fuseau) {
  const iso = lireDateIso(valeur);
  if (Number.isFinite(iso)) return iso;
  if (typeof valeur !== 'string' || !/^\d{4}\/\d{2}\/\d{2} \d{2}:\d{2}:\d{2}$/.test(valeur)) return null;
  const canonique = valeur.replaceAll('/', '-').replace(' ', 'T');
  const locale = Date.parse(canonique + 'Z');
  if (!Number.isFinite(locale)) return null;
  const formater = (instant) => {
    const parts = Object.fromEntries(fuseau.formatToParts(instant).map(({ type, value }) => [type, value]));
    return `${parts.year}-${parts.month}-${parts.day}T${parts.hour}:${parts.minute}:${parts.second}`;
  };
  const dates = [-86_400_000, 0, 86_400_000].map((delta) => {
    const voisin = locale + delta;
    return locale - (Date.parse(formater(voisin) + 'Z') - voisin);
  }).filter((date) => formater(date) === canonique);
  return dates.length ? Math.min(...dates) : null;
}

function creerSauvegardesDsm(env, appeler) {
  const fuseau = new Intl.DateTimeFormat('fr-CA', { timeZone: env.SYNOLOGY_SAUVEGARDES_FUSEAU || 'Europe/Paris',
    year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', second: '2-digit', hourCycle: 'h23' });
  const requete = new URLSearchParams({ api: 'SYNO.Backup.Task', version: '1', method: 'list',
    additional: JSON.stringify(['last_bkp_time', 'last_bkp_result']) });
  return creerLecteurDsm(env, async (lire) => {
    const r = await lire('/webapi/entry.cgi?' + requete);
    const taches = r?.data?.task_list;
    if (r?.success !== true || !Array.isArray(taches)) return null;
    return taches.slice(0, TACHE_MAX).flatMap((tache) => {
      const id = tache?.repo_id;
      if (!Number.isSafeInteger(id) || id < 0 || id > 999_999_999) return [];
      const date = tache.last_bkp_result === 'done' ? lireDateDsm(tache.last_bkp_end_time || tache.last_bkp_time, fuseau) : null;
      return [{ id: 'synology-' + id, date }];
    });
  }, appeler);
}

export function creerLecteurSauvegardes({ env, dossierDonnees, appeler }) {
  const dossier = join(dossierDonnees, 'sauvegardes');
  let dsm, configurationDsm;
  return async () => {
    // Recréer la session DSM quand les paramètres du coffre changent.
    const configuration = [env.SYNOLOGY_URL, env.SYNOLOGY_USERNAME, env.SYNOLOGY_PASSWORD, env.SYNOLOGY_CERT_SHA256];
    if (!configurationDsm || configuration.some((v, i) => v !== configurationDsm[i])) {
      configurationDsm = configuration;
      try { dsm = creerSauvegardesDsm(env, appeler); } catch { dsm = () => null; }
    }
    const resultats = await Promise.allSettled([sauvegardesPortail(dossier),
      Promise.resolve().then(() => dsm ? dsm() : [])]);
    return Object.fromEntries(['portail', 'synology'].map((id, i) =>
      [id, resultats[i].status === 'fulfilled' ? resultats[i].value : null]));
  };
}
