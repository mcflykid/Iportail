import { decalerJour, jourParis, textePublic } from '../../sources/commun.js';
import { configurerSecret, ouvrirService } from './http.js';
import { requeteJson } from '../../catalogue/transport.js';
import { lireSecret } from '../../medias/secret.js';
import { liste } from './mesures.js';

import { prowlarr as lireCompteursProwlarr, sonarr as lireCompteursSonarr, radarr as lireCompteursRadarr } from './services.js';
const HEURE = new Intl.DateTimeFormat('fr-FR', { timeZone: 'Europe/Paris', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' });
const ISO_INSTANT = /^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d(?:\.\d+)?(?:Z|[+-]\d\d:\d\d)$/i;
const instant = (v) => typeof v === 'string' && ISO_INSTANT.test(v) ? Date.parse(v) : NaN;
const quantite = (v) => Number.isSafeInteger(v) && v >= 0 ? v : null;
const nonNegatif = (v) => Number.isFinite(v) && v >= 0 && v <= Number.MAX_SAFE_INTEGER;
const lireBloc = (promesse) => promesse.catch(() => null);

function dateCivile(date) {
  return /^\d{4}-\d\d-\d\d$/.test(date ?? '') && Number.isFinite(Date.parse(date)) && decalerJour(date, 0) === date;
}

export function periodeCalendrier(parametres) {
  const debut = parametres.get('debut'), fin = parametres.get('fin');
  // On réserve une journée à la marge UTC de chaque côté.
  if (parametres.size !== 2 || !dateCivile(debut) || !dateCivile(fin) ||
      debut <= '0000-01-01' || fin >= '9999-12-31' || fin <= debut ||
      Date.parse(fin) - Date.parse(debut) > 90 * 86_400_000) return null;
  return { debut, fin };
}

export const comparerSorties = (a, b) => a.date.localeCompare(b.date) ||
  a.heure.localeCompare(b.heure) || a.titre.localeCompare(b.titre, 'fr');

function lireDuree(v) {
  const m = typeof v === 'string' && /^(?:(\d{1,6})\.)?(\d{1,6}):([0-5]\d):([0-5]\d)(?:\.\d+)?$/.exec(v);
  return m ? (Number(m[1] ?? 0) * 24 + Number(m[2])) * 3600 + Number(m[3]) * 60 + Number(m[4]) : null;
}

async function lireFile(json, secret, sonarr, maintenant) {
  const lignes = liste(await json('/api/v3/queue/details?' + (sonarr ? 'includeSeries=true' : 'includeMovie=true')));
  return lignes.slice(0, 20).flatMap((ligne) => {
    const titre = textePublic(ligne?.[sonarr ? 'series' : 'movie']?.title, secret) || textePublic(ligne?.title, secret);
    if (!titre) return [];
    const taille = ligne.size, reste = ligne.sizeleft ?? ligne.sizeLeft;
    const complet = nonNegatif(taille) && taille > 0 && nonNegatif(reste) && reste <= taille;
    const progression = complet ? Math.round(1000 * (taille - reste) / taille) / 10 : null;
    const echeance = instant(ligne.estimatedCompletionTime);
    const restant = lireDuree(ligne.timeleft ?? ligne.timeLeft)
      ?? (echeance > maintenant ? Math.ceil((echeance - maintenant) / 1000) : null);
    return [{ titre, progression, debit: complet && reste > 0 && restant > 0 ? Math.round(reste / restant) : null, restant }];
  });
}

async function lireCalendrier(json, secret, sonarr, maintenant, fenetre) {
  const { debut, fin } = fenetre ?? { debut: jourParis(maintenant), fin: decalerJour(jourParis(maintenant), 7) };
  // La période est filtrée en jours civils de Paris après la lecture en UTC.
  const params = new URLSearchParams({ start: decalerJour(debut, -1), end: decalerJour(fin, fenetre ? 0 : 1) });
  if (sonarr) params.set('includeSeries', 'true');
  const [calendrier, file] = await Promise.all([
    json('/api/v3/calendar?' + params),
    fenetre ? lireBloc(json('/api/v3/queue/details')) : null,
  ]);
  if (!Array.isArray(calendrier)) throw new Error('Calendrier indisponible');
  const ids = Array.isArray(file) ? new Set(file.map((ligne) => ligne?.[sonarr ? 'episodeId' : 'movieId'])) : null;
  const sorties = [];
  for (const ligne of calendrier) {
    const titre = textePublic(sonarr ? ligne?.series?.title : ligne?.title, secret);
    if (!titre) continue;
    const etat = ligne.hasFile === true ? 'telecharge'
      : quantite(ligne.id) !== null && ids?.has(ligne.id) ? 'en-cours'
        : ids && ligne.hasFile === false ? 'manquant' : null;
    const extra = fenetre ? { etat, source: sonarr ? 'sonarr' : 'radarr' } : {};
    if (sonarr) {
      const diffusion = instant(ligne.airDateUtc);
      if (!Number.isFinite(diffusion)) continue;
      const { seasonNumber: saison, episodeNumber: episode } = ligne;
      const numero = quantite(saison) !== null && quantite(episode) !== null ? `S${saison} · É${episode}` : '';
      sorties.push({ date: jourParis(diffusion), heure: HEURE.format(diffusion), titre,
        detail: [numero, textePublic(ligne.title, secret)].filter(Boolean).join(' · ').slice(0, 160), type: 'serie', ...extra });
    } else {
      for (const [champ, detail] of [['inCinemas', 'Au cinéma'], ['digitalRelease', 'En numérique'], ['physicalRelease', 'En physique']]) {
        const valeur = ligne[champ];
        if (typeof valeur !== 'string' || !/^\d{4}-\d\d-\d\d(?:T|$)/.test(valeur)) continue;
        const date = valeur.slice(0, 10);
        if (date >= debut && date < fin && dateCivile(date)) {
          sorties.push({ date, heure: '', titre, detail, type: 'film', ...extra });
        }
      }
    }
  }
  return sorties.filter(({ date }) => date >= debut && date < fin)
    .sort(comparerSorties).slice(0, fenetre ? 1000 : 100);
}

async function lireSante(json, prowlarr, maintenant) {
  const prefixe = prowlarr ? '/api/v1/' : '/api/v3/';
  const [sante, blocages] = await Promise.all([
    lireBloc(json(prefixe + 'health').then(liste)),
    prowlarr ? lireBloc(json(prefixe + 'indexerstatus').then(liste)) : null,
  ]);
  const alertes = sante?.filter((ligne) => ['warning', 'error'].includes(ligne?.type));
  const indexeurs = prowlarr ? blocages?.filter((v) => instant(v?.disabledTill) > maintenant).length
    : alertes?.filter((v) => ['IndexerStatusCheck', 'IndexerLongTermStatusCheck'].includes(v.source)).length;
  return { alertes: alertes?.length ?? null, libre: null, indexeurs: indexeurs ?? null };
}

async function titreDemande(r, json, secret, medias) {
  const type = r?.type, id = r?.media?.tmdbId;
  if (!['movie', 'tv'].includes(type) || !Number.isSafeInteger(id) || id <= 0 || id > 2_147_483_647) return '';
  const chemin = '/api/v1/' + type + '/' + id;
  if (!medias.has(chemin)) medias.set(chemin, lireBloc(json(chemin)));
  const media = await medias.get(chemin);
  return textePublic(type === 'tv' ? media?.name : media?.title, secret);
}

async function lireDemandesCalendrier(json, secret, { debut, fin }) {
  const demandes = [], taille = 25;
  // Seerr fournit les demandes triées par création, sans filtre de date.
  for (let skip = 0; skip < 100; skip += taille) {
    const reponse = await json('/api/v1/request?filter=all&take=' + taille + '&skip=' + skip + '&sort=added');
    if (!Array.isArray(reponse?.results)) throw new Error('Demandes indisponibles');
    const page = reponse.results.slice(0, taille).flatMap((r) => {
      const creation = instant(r?.createdAt);
      return Number.isFinite(creation) ? [{ r, creation, date: jourParis(creation) }] : [];
    });
    demandes.push(...page.filter(({ date }) => date >= debut && date < fin));
    if (reponse.results.length < taille || page.some(({ date }) => date < debut)) break;
  }
  const medias = new Map(), sorties = [];
  // Les titres sont chargés par groupes avec le même délai global que la liste.
  for (let i = 0; i < demandes.length; i += 10) {
    sorties.push(...await Promise.all(demandes.slice(i, i + 10).map(async ({ r, creation, date }) => {
      const statut = r.is4k === true ? r.media?.status4k : r.media?.status;
      const etat = statut === 5 ? 'telecharge' : [3, 4].includes(statut) ? 'en-cours' : 'manquant';
      return { date, heure: HEURE.format(creation), titre: await titreDemande(r, json, secret, medias) || 'Titre indisponible',
        detail: r.type === 'tv' ? 'Demande de série' : 'Demande de film', type: 'demande', source: 'seerr', etat };
    })));
  }
  return sorties;
}

async function lireDemandes(json, secret) {
  const reponse = await json('/api/v1/request?filter=pending&take=9&skip=0&sort=added');
  const medias = new Map();
  return Promise.all(liste(reponse?.results).slice(0, 9).map(async (r) => {
    const titre = await titreDemande(r, json, secret, medias);
    const nom = textePublic(r?.requestedBy?.displayName, secret);
    const court = nom.split(/\s+/, 1)[0];
    const demandeur = /^[\p{L}][\p{L}\p{M}'’\-]{0,23}$/u.test(court) ? court : '';
    const date = instant(r?.createdAt);
    return { titre: titre || 'Titre indisponible', demandeur, date: Number.isFinite(date) ? jourParis(date) : '' };
  }));
}

async function lireSeerr(json, secret, listeDemandes) {
  const [compte, incidents, demandes] = await Promise.all([
    lireBloc(json('/api/v1/request/count')), lireBloc(json('/api/v1/issue/count')),
    listeDemandes ? lireBloc(lireDemandes(json, secret)) : null,
  ]);
  return { compteurs: { attente: quantite(compte?.pending), cours: quantite(compte?.processing),
    disponibles: quantite(compte?.available), problemes: quantite(incidents?.open) }, demandes };
}

export function creerLecteurServiceRiche(nom, env, appeler, config) {
  const prefixe = nom.toUpperCase();
  const adresse = config?.url ?? env[prefixe + '_URL'];
  if (!adresse) return null;
  const secret = configurerSecret(env, prefixe + '_API_KEY', nom + '-key');
  return async (section, fenetre) => {
    const signal = AbortSignal.timeout(4000);
    const client = config ? null : await ouvrirService(adresse, secret, appeler);
    const cle = client?.secret ?? await lireSecret(config?.cle);
    const headers = { 'X-Api-Key': cle };
    // Une URL saisie dans la Boutique conserve le contrôle d'origine et la résolution DNS épinglée du catalogue.
    const json = config ? (chemin) => (config.lireJson ?? requeteJson)(adresse.replace(/\/$/, '') + chemin, {
      headers, signal, originesAutorisees: [new URL(adresse).origin],
    }) : (chemin) => client.json(chemin, { method: 'GET', headers }, signal);
    const maintenant = Date.now(), sonarr = nom === 'sonarr', prowlarr = nom === 'prowlarr';
    if (section === 'calendrier' && nom === 'seerr') return lireDemandesCalendrier(json, cle, fenetre);
    if (section === 'calendrier') return lireCalendrier(json, cle, sonarr, maintenant, fenetre);
    if (section === 'sorties') return lireCalendrier(json, cle, sonarr, maintenant);
    if (section === 'file') return lireFile(json, cle, sonarr, maintenant);
    if (nom === 'seerr') return lireSeerr(json, cle, section !== 'compact');
    const lireArr = sonarr ? lireCompteursSonarr : lireCompteursRadarr;
    const [sante, compteurs] = await Promise.all([
      lireSante(json, prowlarr, maintenant), prowlarr ? lireBloc(lireCompteursProwlarr(json))
        : config ? lireBloc(lireArr(json)) : null,
    ]);
    return { sante, compteurs };
  };
}

export const sonarrRadarrDemo = {
  sonarr: [['Recherché', 7], ['Manquant', 12], ['En attente', 2], ['Séries', 87]],
  radarr: [['Recherché', 3], ['Manquant', 6], ['En attente', 1], ['Films', 154]],
};

export function demoServiceRiche(nom, section) {
  if (section === 'sorties') return Array.from({ length: 7 }, (_, i) => ({
    date: decalerJour(jourParis(), i), heure: nom === 'sonarr' ? '20:30' : '',
    titre: (nom === 'sonarr' ? 'Série' : 'Film') + ' de démonstration ' + (i + 1),
    detail: nom === 'sonarr' ? 'S1 · É' + (i + 1) : 'En numérique', type: nom === 'sonarr' ? 'serie' : 'film',
  }));
  if (section === 'file') return Array.from({ length: 7 }, (_, i) => ({
    titre: 'Téléchargement de démonstration ' + (i + 1), progression: 84 - i * 10,
    debit: i < 4 ? 1_200_000 - i * 180_000 : null, restant: i < 4 ? 95 + i * 430 : null,
  }));
  if (nom === 'seerr') return {
    compteurs: { attente: 8, cours: 4, disponibles: 38, problemes: 2 },
    demandes: section === 'compact' ? null : Array.from({ length: 8 }, (_, i) => ({
      titre: 'Demande de démonstration ' + (i + 1), demandeur: ['Camille', 'Lou', 'Alex'][i % 3], date: decalerJour(jourParis(), -i),
    })),
  };
  return { sante: { alertes: 2, indexeurs: 1, libre: null },
    compteurs: nom === 'prowlarr' ? [['Captures', 1149], ['Requêtes', 1850], ['Captures échouées', 21], ['Demandes échouées', 6]] : sonarrRadarrDemo[nom] };
}
