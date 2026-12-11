const HEURE = 3_600_000;
const JOURS = 4;
const SEUIL_PRECIPITATIONS = 1; // mm d’équivalent eau sur une heure
const ISO_HEURE = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}$/;

export const PARAMETRES_PREVISIONS = [
  'current=temperature_2m,apparent_temperature,weather_code,is_day,relative_humidity_2m,wind_speed_10m,wind_gusts_10m,surface_pressure,wind_direction_10m,dew_point_2m',
  'daily=temperature_2m_max,temperature_2m_min,weather_code,precipitation_probability_max,uv_index_max,sunrise,sunset',
  'hourly=temperature_2m,weather_code,precipitation_probability,precipitation,surface_pressure,cloud_cover,wind_speed_10m,is_day',
  `forecast_days=${JOURS}&past_days=1&timezone=auto&timeformat=unixtime`,
].join('&');

const nombre = (v, min = -Infinity, max = Infinity) => Number.isFinite(v) && v >= min && v <= max ? v : null;
const arrondi = (v, precision = 1) => v === null ? null : Math.round(v * precision) / precision;
const champ = (tableau, i) => Array.isArray(tableau) ? tableau[i] : undefined;

function fuseauPrevisions(valeur) {
  if (valeur === undefined) return undefined;
  if (typeof valeur !== 'string') return null;
  try {
    return new Intl.DateTimeFormat('fr-FR', { timeZone: valeur }).resolvedOptions().timeZone;
  } catch {
    return null;
  }
}

function heureCivile(texte) {
  if (typeof texte !== 'string' || !ISO_HEURE.test(texte)) return null;
  const t = Date.parse(texte + 'Z');
  return Number.isFinite(t) && new Date(t).toISOString().slice(0, 16) === texte ? t : null;
}

function instant(valeur, decalage) {
  if (Number.isInteger(valeur) && valeur >= 0 && valeur < 253402214400) return valeur * 1000;
  const civile = heureCivile(valeur);
  return civile === null ? null : civile - decalage * 1000;
}

function formateurLocal(fuseau, decalage) {
  const format = fuseau && new Intl.DateTimeFormat('fr-CA', { timeZone: fuseau, year: 'numeric', month: '2-digit',
    day: '2-digit', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' });
  return (t) => {
    if (!format) return new Date(t + decalage * 1000).toISOString().slice(0, 16);
    const parties = Object.fromEntries(format.formatToParts(t).map(({ type, value }) => [type, value]));
    return `${parties.year}-${parties.month}-${parties.day}T${parties.hour}:${parties.minute}`;
  };
}

// Une valeur de précipitations à H décrit l’intervalle [H−1, H]. On ne somme que des heures complètes.
function cumulsPrecipitations(horaire, index, repere, dateJour, local) {
  if (!Array.isArray(horaire?.precipitation) || repere === null) return null;
  const mm = (t) => nombre(champ(horaire.precipitation, index.get(t)), 0);
  const somme = (debut, fin) => {
    let total = 0;
    for (let t = debut + HEURE; t <= fin; t += HEURE) {
      const valeur = mm(t);
      if (valeur === null) return null;
      total += valeur;
    }
    return arrondi(total, 10);
  };
  let debut = repere, fin = repere, prochaine = null;
  // Les heures réelles autour d’un changement d’heure sont consécutives, même si leurs libellés ne le sont pas.
  while (local(debut - HEURE).startsWith(dateJour)) debut -= HEURE;
  while (local(fin).startsWith(dateJour)) fin += HEURE;
  for (let t = repere + HEURE; t <= repere + 24 * HEURE; t += HEURE) {
    const valeur = mm(t);
    if (valeur === null) break;
    if (valeur < SEUIL_PRECIPITATIONS) continue;
    prochaine = { debut: local(t - HEURE).slice(11), fin: local(t).slice(11), mm: arrondi(valeur, 10) };
    break;
  }
  return {
    ecoulees: local(debut) === dateJour + 'T00:00' ? somme(debut, repere) : null,
    prevues: !local(fin).startsWith(dateJour) && local(fin).slice(11) === '00:00' ? somme(repere, fin) : null,
    prochaine,
  };
}

export function lirePrevisions(j, ville) {
  const c = j?.current, dj = j?.daily, hourly = j?.hourly;
  const temperature = nombre(c?.temperature_2m, -150, 100), code = nombre(c?.weather_code, 0, 99);
  if (temperature === null || code === null) throw new Error('réponse inattendue');
  const fuseau = fuseauPrevisions(j.timezone);
  const offset = nombre(j.utc_offset_seconds, -14 * 3600, 14 * 3600);
  const decalage = Number.isInteger(offset) ? offset : 0;
  const actuel = instant(c.time, decalage);
  // Les anciennes réponses en ISO contiennent déjà des heures civiles au décalage fourni.
  const local = formateurLocal(typeof c.time === 'number' ? fuseau : null, decalage);
  const dateJour = actuel === null ? null : local(actuel).slice(0, 10);

  // L’index garde le même rang pour toutes les mesures, même si une variable manque sur certains créneaux.
  const index = new Map();
  if (Array.isArray(hourly?.time)) for (const [i, heure] of hourly.time.entries()) {
    const t = instant(heure, decalage);
    if (t !== null && !index.has(t)) index.set(t, i);
  }
  const temps = [...index.keys()].sort((a, b) => a - b);
  const repere = actuel === null ? null : temps.findLast((t) => t <= actuel && t > actuel - HEURE) ?? null;
  const prochaines = [];
  if (actuel !== null) for (const t of temps) {
    if (t < (repere ?? actuel)) continue;
    if (t >= (repere ?? actuel) + 24 * HEURE || prochaines.length === 24) break;
    const i = index.get(t);
    const tt = nombre(champ(hourly.temperature_2m, i), -150, 100), cc = nombre(champ(hourly.weather_code, i), 0, 99);
    if (tt === null || cc === null) continue;
    const heure = local(t).slice(11);
    const jour = champ(hourly.is_day, i);
    prochaines.push({ h: Number(heure.slice(0, 2)), minute: Number(heure.slice(3)), actuelle: t === repere,
      temperature: arrondi(tt), code: cc, pluie: arrondi(nombre(champ(hourly.precipitation_probability, i), 0, 100)),
      precipitations: nombre(champ(hourly.precipitation, i), 0), nuages: arrondi(nombre(champ(hourly.cloud_cover, i), 0, 100)),
      vent: arrondi(nombre(champ(hourly.wind_speed_10m, i), 0)), jour: jour === 0 || jour === 1 ? jour === 1 : null });
  }

  // Les jours du fournisseur sont agrégés à minuit au décalage fixe de la réponse, même autour d’un changement d’heure.
  const dateFixe = formateurLocal(null, decalage);
  const jours = [];
  let iJour = !Array.isArray(dj?.time) ? 0 : -1;
  if (Array.isArray(dj?.time)) for (const [i, brut] of dj.time.entries()) {
    const t = instant(typeof brut === 'string' ? brut + 'T00:00' : brut, decalage);
    if (t === null) continue;
    const date = dateFixe(t).slice(0, 10);
    if (date === dateJour) iJour = i;
    const distance = dateJour === null ? i : (Date.parse(date) - Date.parse(dateJour)) / (24 * HEURE);
    if (distance < 0 || distance >= JOURS || jours.some((jour) => jour.date === date)) continue;
    const max = nombre(champ(dj.temperature_2m_max, i), -150, 100), min = nombre(champ(dj.temperature_2m_min, i), -150, 100);
    const cc = nombre(champ(dj.weather_code, i), 0, 99);
    if (max === null || min === null || min > max || cc === null) continue;
    jours.push({ date, max: arrondi(max), min: arrondi(min), code: cc, pluie: arrondi(nombre(champ(dj.precipitation_probability_max, i), 0, 100)) });
  }
  jours.sort((a, b) => a.date.localeCompare(b.date));
  const duJour = (cle) => champ(dj?.[cle], iJour);
  const lever = instant(duJour('sunrise'), decalage), coucher = instant(duJour('sunset'), decalage);
  const hhmm = (t) => t === null ? null : local(t).slice(11);
  const pression = (t) => nombre(champ(hourly?.surface_pressure, index.get(t)), 1, 1500);
  const pressionHoraire = repere === null ? null : pression(repere);
  const pressionAvant = repere === null ? null : pression(repere - 3 * HEURE);
  const direction = arrondi(nombre(c.wind_direction_10m, 0, 360));
  const details = {
    humidite: arrondi(nombre(c.relative_humidity_2m, 0, 100)), pointRosee: arrondi(nombre(c.dew_point_2m, -150, 100), 10),
    vent: arrondi(nombre(c.wind_speed_10m, 0)), rafales: arrondi(nombre(c.wind_gusts_10m, 0)), directionVent: direction === 360 ? 0 : direction,
    pression: arrondi(nombre(c.surface_pressure, 1, 1500)),
    tendancePression: pressionAvant === null || pressionHoraire === null ? null : arrondi(pressionHoraire - pressionAvant, 10),
    uv: nombre(duJour('uv_index_max'), 0), lever: hhmm(lever), coucher: hhmm(coucher),
    dureeJour: lever !== null && coucher !== null && coucher > lever ? Math.round((coucher - lever) / 60_000) : null,
    precipitations: cumulsPrecipitations(hourly, index, repere, dateJour, local),
    visibilite: arrondi(nombre(c.visibility, 0), 0.01),
  };
  const valeur = { ville, fuseau, dateJour, temperature: arrondi(temperature, 10),
    ressenti: arrondi(nombre(c.apparent_temperature, -150, 100)), code, jour: c.is_day === 1,
    max: arrondi(nombre(duJour('temperature_2m_max'), -150, 100)), min: arrondi(nombre(duJour('temperature_2m_min'), -150, 100)),
    heures: prochaines.slice(0, 6), prochaines, jours, details };
  // En ISO, le décalage fourni est nécessaire pour dater le relevé en UTC.
  return { valeur, mesure: typeof c.time === 'number' || Number.isInteger(offset) ? actuel : null };
}
