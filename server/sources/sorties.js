import { clientConfigure, decalerJour, jourParis, nombre, textePublic } from './commun.js';

const HEURE_PARIS = new Intl.DateTimeFormat('fr-FR', {
  timeZone: 'Europe/Paris', hour: '2-digit', minute: '2-digit', hourCycle: 'h23',
});

async function calendrier(ouvrir, debut, fin, signal, series = false) {
  const client = await ouvrir();
  const params = new URLSearchParams({ start: debut, end: fin });
  if (series) params.set('includeSeries', 'true');
  const lignes = await client.json('/api/v3/calendar?' + params, {
    headers: { 'X-Api-Key': client.secret },
  }, signal);
  if (!Array.isArray(lignes)) throw new Error('Calendrier invalide');
  return { lignes, secret: client.secret };
}

function films({ lignes, secret }) {
  const sorties = [];
  for (const film of lignes) {
    const titre = textePublic(film?.title, secret);
    if (!titre) continue;
    for (const [champ, detail] of [['inCinemas', 'Au cinéma'], ['digitalRelease', 'En numérique']]) {
      const valeur = film[champ];
      if (typeof valeur !== 'string' || !/^\d{4}-\d{2}-\d{2}(?:$|T)/.test(valeur)) continue;
      const date = valeur.slice(0, 10);
      if (!Number.isFinite(Date.parse(date)) || decalerJour(date, 0) !== date) continue;
      sorties.push({ date, heure: '', titre, detail, type: 'film', ordre: '' });
    }
  }
  return sorties;
}

function episodes({ lignes, secret }) {
  const groupes = new Map();
  for (const ligne of lignes) {
    const diffusion = ligne?.airDateUtc;
    const instant = typeof diffusion === 'string' && /(?:Z|[+-]\d\d:\d\d)$/i.test(diffusion)
      ? Date.parse(diffusion) : NaN;
    const titre = textePublic(ligne?.series?.title, secret);
    if (!titre || !Number.isFinite(instant)) continue;
    const saison = nombre(ligne.seasonNumber);
    const numero = nombre(ligne.episodeNumber);
    const cle = JSON.stringify([ligne.series.id ?? titre, instant, saison]);
    const groupe = groupes.get(cle) ?? { titre, instant, saison, episodes: new Map() };
    groupe.episodes.set(numero, textePublic(ligne.title, secret));
    groupes.set(cle, groupe);
  }

  const sorties = [];
  for (const { titre, instant, saison, episodes: numeros } of groupes.values()) {
    const date = jourParis(instant);
    const ordre = HEURE_PARIS.format(instant);
    const [heures, minutes] = ordre.split(':').map(Number);
    const heure = heures + ' h' + (minutes ? ' ' + String(minutes).padStart(2, '0') : '');
    const tries = [...numeros.keys()].filter((numero) => Number.isInteger(numero) && numero > 0).sort((a, b) => a - b);
    const plages = [];
    for (const numero of tries) {
      const derniere = plages.at(-1);
      if (derniere && numero === derniere.fin + 1) derniere.fin = numero;
      else plages.push({ debut: numero, fin: numero });
    }
    const liste = plages.map(({ debut, fin }) => 'É' + debut + (debut === fin ? '' : '–' + fin)).join(', ');
    const detail = [Number.isInteger(saison) && saison >= 0 ? 'S' + saison : '', liste,
      numeros.size === 1 ? [...numeros.values()][0] : ''].filter(Boolean).join(' · ').slice(0, 160);
    sorties.push({ date, heure, titre, detail, type: 'serie', ordre });
  }
  return sorties;
}

export function creerSorties(env) {
  const sonarr = clientConfigure(env.SONARR_URL, env.SONARR_API_KEY_FILE, env.SONARR_API_KEY);
  const radarr = clientConfigure(env.RADARR_URL, env.RADARR_API_KEY_FILE, env.RADARR_API_KEY);
  if (!sonarr && !radarr) return null;

  return async () => {
    const debut = jourParis();
    const fin = decalerJour(debut, 30);
    const margeAvant = decalerJour(debut, -1);
    const margeApres = decalerJour(fin, 1);
    const signal = AbortSignal.timeout(4000);
    const [series, cinema] = await Promise.allSettled([
      sonarr ? calendrier(sonarr, margeAvant, margeApres, signal, true).then(episodes) : [],
      radarr ? calendrier(radarr, margeAvant, margeApres, signal).then(films) : [],
    ]);
    if (series.status === 'rejected') throw series.reason;
    if (cinema.status === 'rejected') throw cinema.reason;
    const elements = [...series.value, ...cinema.value]
      .filter(({ date }) => date >= debut && date <= fin)
      .sort((a, b) => a.date.localeCompare(b.date) || a.ordre.localeCompare(b.ordre) || a.titre.localeCompare(b.titre, 'fr'))
      .slice(0, 6)
      .map(({ ordre, ...sortie }) => sortie);
    return { elements };
  };
}
