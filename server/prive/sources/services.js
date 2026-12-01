import { textePublic } from '../../sources/commun.js';
import { configurerSecret, ouvrirService } from './http.js';
import { creerQbittorrent } from './qbittorrent.js';

import { compteur, liste, ipPublique } from './mesures.js';

const PAGINATION = '?page=1&pageSize=1';

async function plex(json) {
  const bibliotheques = (await json('/library/sections'))?.MediaContainer;
  const genres = { artist: 'Albums', movie: 'Films', show: 'Séries' };
  const totaux = { artist: 0, movie: 0, show: 0 };
  const sections = liste(bibliotheques?.Directory ?? (bibliotheques?.size === 0 ? [] : null))
    .filter((section) => section && Object.hasOwn(genres, section.type) && /^\d{1,12}$/.test(String(section.key)));
  if (sections.length > 32) throw new Error('Trop de bibliothèques Plex');
  const uniques = new Map(sections.map((section) => [String(section.key), section]));
  const travaux = [...uniques.values()];
  for (let i = 0; i < travaux.length; i += 6) {
    const groupe = await Promise.all(travaux.slice(i, i + 6).map(async ({ type, key }) => {
      const fin = type === 'artist' ? '/albums' : '/all';
      const { MediaContainer } = await json('/library/sections/' + key + fin, {
        'X-Plex-Container-Start': '0', 'X-Plex-Container-Size': '1',
      });
      // Avec une page d'un élément, totalSize donne le nombre réel de résultats.
      if (MediaContainer?.offset !== undefined && MediaContainer.totalSize == null && MediaContainer.size !== 0) {
        throw new Error('Total Plex absent');
      }
      const total = MediaContainer?.totalSize ?? MediaContainer?.size;
      return { type, total: compteur(total) };
    }));
    for (const { type, total } of groupe) totaux[type] += total;
  }
  return Object.entries(genres).map(([type, libelle]) => [libelle, totaux[type]]);
}

async function kavita(json) {
  const stats = await json('/api/Stats/server/stats');
  return [['Séries', compteur(stats?.seriesCount)], ['Fichiers', compteur(stats?.totalFiles)]];
}

async function tautulli(json, secret) {
  const { response } = await json('/api/v2?cmd=get_activity');
  if (response?.result !== 'success') throw new Error('Activité Tautulli invalide');
  const sessions = liste(response.data?.sessions ?? []).slice(0, 8);
  const titres = sessions.map((session) => textePublic(session?.title, secret)).filter(Boolean);
  // Tuiles du widget Moyen : lectures en cours, directes, transcodées et débit total (comme les autres services).
  const compte = (v) => { const n = Number(v); return Number.isInteger(n) && n >= 0 && n < 1000 ? n : 0; };
  const debit = Number(response.data?.total_bandwidth);
  const valeurs = [['En lecture', compte(response.data?.stream_count ?? sessions.length)], ['Direct', compte(response.data?.stream_count_direct_play)],
    ['Transcodage', compte(response.data?.stream_count_transcode)], ['Débit', Number.isFinite(debit) && debit >= 0 ? Math.round(debit * 125) : 0, 'o/s']];
  void titres;
  // Liste détaillée pour le grand widget (route privée seulement) : titre, série, avancement, état, mode, définition, utilisateur.
  const etats = { playing: 'lecture', paused: 'pause', buffering: 'tampon' };
  const detail = liste(response.data?.sessions ?? []).slice(0, 50).map((s) => {
    const titre = textePublic(s?.full_title || s?.title, secret);
    if (!titre) return null;
    const progression = Number(s?.progress_percent);
    return { titre, serie: textePublic(s?.grandparent_title, secret) || '', progression: Number.isFinite(progression) ? Math.max(0, Math.min(100, Math.round(progression))) : 0,
      etat: etats[s?.state] || 'lecture', mode: s?.transcode_decision === 'transcode' ? 'transcodage' : 'direct',
      resolution: textePublic(s?.stream_video_full_resolution || s?.video_full_resolution, secret) || '', utilisateur: textePublic(s?.friendly_name || s?.user, secret).slice(0, 40) };
  }).filter(Boolean);
  return { valeurs, sessions: detail };
}

async function gluetun(json, secret) {
  const tunnel = await json('/v1/vpn/status');
  if (tunnel?.status === 'stopped') return [['IP publique', '—'], ['Région', '—'], ['Pays', '—']];
  if (tunnel?.status !== 'running') throw new Error('État Gluetun inconnu');
  const [lieu, transfert] = await Promise.all([
    json('/v1/publicip/ip').catch(() => null),
    json('/v1/portforward').catch(() => json('/v1/openvpn/portforwarded')).catch(() => null),
  ]);
  const portValide = (v) => Number.isInteger(v) && v >= 1 && v <= 65535;
  const port = portValide(transfert?.port) ? transfert.port
    : Array.isArray(transfert?.ports) ? transfert.ports.find(portValide) : null;
  const region = textePublic(lieu?.region, secret);
  const pays = textePublic(lieu?.country, secret);
  const ip = ipPublique(lieu?.public_ip, secret) ?? '—';
  const nomValide = (nom) => /^[\p{L}\p{M}][\p{L}\p{M} .’'-]{0,79}$/u.test(nom);
  return [['IP publique', ip], ['Région', nomValide(region) ? region : '—'],
    ['Pays', nomValide(pays) ? paysEnFrancais(pays) : '—'], ...(port ? [['Port ouvert', port]] : [])];
}

export async function prowlarr(json) {
  const stats = await json('/api/v1/indexerstats');
  const mesures = {
    numberOfGrabs: 'Captures', numberOfQueries: 'Requêtes',
    numberOfFailedGrabs: 'Captures échouées', numberOfFailedQueries: 'Demandes échouées',
  };
  const rapports = liste(stats?.indexers);
  return Object.entries(mesures).map(([champ, libelle]) => [libelle,
    compteur(rapports.reduce((total, rapport) => total + compteur(rapport?.[champ]
      ?? rapport?.[champ.replace('Failed', 'Fail')]), 0))]);
}

const lireMesure = (promesse, transformer) => promesse.then(transformer).catch(() => null);

function manquantsDapresStatistiques(series) {
  let total = 0;
  for (const serie of series) {
    if (serie?.monitored === false) continue;
    if (serie?.monitored !== true) return null;
    const { totalEpisodeCount, episodeCount, episodeFileCount } = serie.statistics ?? {};
    if (!Number.isSafeInteger(totalEpisodeCount) || !Number.isSafeInteger(episodeFileCount)
      || episodeFileCount < 0 || episodeFileCount > totalEpisodeCount) return null;
    // episodeCount couvre les épisodes avec fichier, ou surveillés et diffusés.
    // Un épisode hors de ce total rend le nombre de manquants incertain.
    if (totalEpisodeCount !== episodeFileCount && totalEpisodeCount !== episodeCount) return null;
    total += totalEpisodeCount - episodeFileCount;
  }
  return Number.isSafeInteger(total) ? total : null;
}

function compterEpisodesAVenir(calendrier, debut, fin) {
  let total = 0;
  for (const episode of liste(calendrier)) {
    const diffusion = Date.parse(episode?.airDateUtc);
    // Le calendrier est daté. Les épisodes sans date et ceux au-delà de l’horizon ne sont pas comptés.
    if (!(diffusion > debut && diffusion <= fin) || episode.monitored === false || episode.hasFile === true) continue;
    if (episode.monitored !== true || episode.hasFile !== false) throw new Error('Épisode Sonarr illisible');
    total++;
  }
  return total;
}

async function lireManquantsSonarr(json, series, recherches, maintenant) {
  const exact = series === null ? null : manquantsDapresStatistiques(series);
  if (exact !== null) return exact;

  const horizon = maintenant + 365 * 86_400_000;
  // Sonarr v3/v4 filtre aussi la surveillance de la série. Aucun fichier ni image joint par défaut.
  const calendrier = new URLSearchParams({
    start: new Date(maintenant).toISOString(), end: new Date(horizon).toISOString(), unmonitored: 'false',
    includeSeries: 'false',
  });
  const [diffuses, aVenir] = await Promise.all([
    recherches,
    lireMesure(json('/api/v3/calendar?' + calendrier), (v) => compterEpisodesAVenir(v, maintenant, horizon)),
  ]);
  return diffuses === null || aVenir === null ? null : compteur(diffuses + aVenir);
}

export async function sonarr(json) {
  const maintenant = Date.now();
  // Recherché : Wanted > Missing compte les épisodes surveillés et diffusés, sans fichier.
  const recherche = lireMesure(json('/api/v3/wanted/missing' + PAGINATION), (v) => compteur(v?.totalRecords));
  const bibliotheque = lireMesure(json('/api/v3/series'), liste);
  const [recherches, manquants, attente, series] = await Promise.all([
    recherche,
    lireMesure(bibliotheque, (v) => lireManquantsSonarr(json, v, recherche, maintenant)),
    // En attente : nombre de lignes de la file. Séries : taille de la bibliothèque.
    lireMesure(json('/api/v3/queue' + PAGINATION), (v) => compteur(v?.totalRecords)),
    bibliotheque,
  ]);
  return [['Recherché', recherches], ['Manquant', manquants], ['En attente', attente], ['Séries', series?.length ?? null]];
}

function compterFilms(films) {
  let recherches = 0, manquants = 0, avecFichier = 0;
  for (const film of liste(films)) {
    if (typeof film?.hasFile !== 'boolean') throw new Error('Film Radarr invalide');
    if (film.hasFile) avecFichier++;
    else if (typeof film.monitored !== 'boolean') recherches = manquants = null;
    else if (film.monitored) {
      if (manquants !== null) manquants++;
      if (typeof film.isAvailable !== 'boolean') recherches = null;
      else if (film.isAvailable && recherches !== null) recherches++;
    }
  }
  return { recherches, manquants, avecFichier };
}

export async function radarr(json) {
  const [attente, films] = await Promise.all([
    lireMesure(json('/api/v3/queue/status'), (v) => compteur(v?.totalCount)),
    lireMesure(json('/api/v3/movie'), compterFilms),
  ]);
  return [['Recherché', films?.recherches ?? null], ['Manquant', films?.manquants ?? null],
    ['En attente', attente], ['Films', films?.avecFichier ?? null]];
}

async function seerr(json) {
  const compte = await json('/api/v1/request/count');
  return [['En attente', compteur(compte?.pending)], ['Validées', compteur(compte?.approved)],
    ['Complétées', compteur(compte?.completed ?? compte?.available)]];
}

async function posterizarr(json) {
  const { stats } = await json('/api/assets/stats');
  return [['Affiches', compteur(stats?.posters)], ['Saisons', compteur(stats?.seasons)]];
}

const LECTEURS = { plex, kavita, tautulli, gluetun, prowlarr, sonarr, radarr, seerr, posterizarr };

export function creerLecteurService(nom, env, appelerHttp) {
  const adresse = env[nom.toUpperCase() + '_URL'];
  if (!adresse) return null;
  if (nom === 'qbittorrent') {
    const qbit = creerQbittorrent(adresse, env, appelerHttp);
    return async () => {
      const { reception, envoi, telechargements, partage, telechargementsActifs, liste, transfert } = await qbit(AbortSignal.timeout(4000));
      return { telechargementsActifs, liste, transfert, valeurs: [['En téléchargement', telechargements], ['Réception', reception, 'o/s'],
        ['En partage', partage], ['Envoi', envoi, 'o/s']] };
    };
  }

  const variable = { plex: 'PLEX_TOKEN', kavita: 'KAVITA_KEY' }[nom]
    ?? nom.toUpperCase() + '_API_KEY';
  const fichier = nom + '-key';
  const secret = configurerSecret(env, variable, fichier);
  const entete = { plex: 'X-Plex-Token' }[nom] ?? 'X-Api-Key';
  return async () => {
    const client = await ouvrirService(adresse, secret, appelerHttp, nom === 'gluetun' ? { typesJson: ['application/json', 'text/plain'] } : {});
    const signal = AbortSignal.timeout(4000);
    return LECTEURS[nom]((chemin, autres) => client.json(chemin, {
      method: 'GET', headers: { [entete]: client.secret, ...autres },
    }, signal), client.secret);
  };
}

// Gluetun donne le pays en anglais (« Netherlands ») : on le traduit en français (« Pays-Bas ») avec les noms de pays du navigateur de Node.
let tablePays = null;
export function paysEnFrancais(nom) {
  if (!tablePays) {
    tablePays = new Map();
    try {
      const en = new Intl.DisplayNames('en', { type: 'region' }), fr = new Intl.DisplayNames('fr', { type: 'region' });
      for (let a = 65; a <= 90; a++) for (let b = 65; b <= 90; b++) {
        const code = String.fromCharCode(a, b);
        const nomEn = en.of(code), nomFr = fr.of(code);
        if (nomEn && nomFr && nomEn !== code && nomFr !== code) tablePays.set(nomEn.toLowerCase(), nomFr);
      }
    } catch { /* sans données de langue : le nom d'origine est gardé */ }
  }
  return tablePays.get(String(nom).toLowerCase()) ?? nom;
}
