import { cheminsDonnees } from '../../chemins-donnees.js';
import { opendir, lstat } from 'node:fs/promises';
import { join } from 'node:path';
import { creerLecteurDsm } from './synology-native.js';

const TACHE_MAX = 20;
const RESULTATS_DSM = new Map([
  ['done', 'reussie'], ['fail', 'echec'], ['failed', 'echec'], ['interrupt', 'echec'],
  ['running', 'en-cours'], ['backuping', 'en-cours'],
]);

async function sauvegardesPortail(dossier) {
  let derniere = 0, nombre = 0;
  try {
    for await (const entree of await opendir(dossier)) {
      if (++nombre > 200) return null;
      if (!entree.isFile() || !/^disposition-\d{6,16}\.json(?:\.enc)?$/.test(entree.name)) continue;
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

function creerSauvegardesDsm(env, appeler, delaisDsm) {
  const fuseau = new Intl.DateTimeFormat('fr-CA', { timeZone: env.SYNOLOGY_SAUVEGARDES_FUSEAU || 'Europe/Paris',
    year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', second: '2-digit', hourCycle: 'h23' });
  const requete = new URLSearchParams({ api: 'SYNO.Backup.Task', version: '1', method: 'list',
    additional: JSON.stringify(['last_bkp_time', 'last_bkp_result']) });
  return creerLecteurDsm(env, async (lire) => {
    const r = await lire('/webapi/entry.cgi?' + requete);
    const taches = r?.data?.task_list;
    if (r?.success !== true || !Array.isArray(taches)) return null;
    const releves = [], ids = new Set();
    for (const tache of taches.slice(0, TACHE_MAX)) {
      const id = tache?.repo_id;
      if (!Number.isSafeInteger(id) || id < 0 || id > 999_999_999 || ids.has(id)) return null;
      ids.add(id);
      // Certaines versions n’exposent le dernier succès et la progression que dans status.
      let statut;
      if (Number.isSafeInteger(tache.task_id) && tache.task_id >= 0 && tache.task_id <= 999_999_999) {
        const params = new URLSearchParams(requete);
        params.set('method', 'status');
        params.set('task_id', tache.task_id);
        params.set('blOnline', 'false');
        params.set('additional', JSON.stringify(['last_bkp_time', 'last_bkp_result', 'last_bkp_progress', 'last_bkp_success_version']));
        const reponseStatut = await lire('/webapi/entry.cgi?' + params).catch(() => null);
        if (reponseStatut?.success === true) statut = reponseStatut.data;
      }
      const lireChampDate = (champ) => lireDateDsm(statut?.[champ], fuseau) ?? lireDateDsm(tache[champ], fuseau);
      const tentative = lireChampDate('last_bkp_time');
      const progression = statut?.progress?.progress;
      const resultat = RESULTATS_DSM.get(statut?.last_bkp_result ?? tache.last_bkp_result);
      const enCours = resultat === 'en-cours' || (Number.isFinite(progression) && progression >= 0 && progression < 100);
      const etat = enCours ? 'en-cours' : resultat ?? 'inconnu';
      const succesDeclare = lireChampDate('last_bkp_success_time');
      const fin = lireChampDate('last_bkp_end_time');
      // Une progression peut coexister avec le résultat de l’exécution précédente.
      const date = etat === 'reussie' ? Math.max(succesDeclare ?? 0, fin ?? 0, tentative ?? 0) || null : succesDeclare;
      releves.push({ id: 'synology-' + id, date, tentative, etat });
    }
    return releves;
  }, appeler, Date.now, delaisDsm);
}

export function creerLecteurSauvegardes({ env, dossierDonnees, appeler, delaisDsm }) {
  const dossier = cheminsDonnees(dossierDonnees).sauvegardes;
  let dsm, configurationDsm;
  return async () => {
    // Recréer la session DSM quand les paramètres du coffre changent.
    const configuration = [env.SYNOLOGY_URL, env.SYNOLOGY_NOM_TLS, env.SYNOLOGY_USERNAME, env.SYNOLOGY_PASSWORD, env.SYNOLOGY_CERT_SHA256,
      env.SYNOLOGY_SAUVEGARDES_FUSEAU, env.SYNOLOGY_USERNAME_FILE, env.SYNOLOGY_PASSWORD_FILE];
    if (!configurationDsm || configuration.some((v, i) => v !== configurationDsm[i])) {
      configurationDsm = configuration;
      try { dsm = creerSauvegardesDsm(env, appeler, delaisDsm); } catch { dsm = () => null; }
    }
    const resultats = await Promise.allSettled([sauvegardesPortail(dossier),
      Promise.resolve().then(() => dsm?.())]);
    return Object.fromEntries(['portail', 'synology'].map((id, i) =>
      [id, resultats[i].status === 'fulfilled' ? resultats[i].value : null]));
  };
}
