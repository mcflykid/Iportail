import { formatDate } from './region.js';
import { FUSEAU_DEFAUT } from './widgets-variantes.js';

const OPTIONS_DATE = {
  year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', hourCycle: 'h23',
};
const RAD = Math.PI / 180;
const minutes = (hhmm) => Number(hhmm.slice(0, 2)) * 60 + Number(hhmm.slice(3));

export function coordonneesMeteo(disposition) {
  for (const page of disposition.pages) {
    if (page.prive) continue;
    for (const item of page.elements) {
      const ids = item.type === 'widget' ? [item.id] : item.type === 'pile' ? disposition.piles?.[item.id]?.widgets ?? [] : [];
      for (const id of ids) {
        const widget = disposition.widgets[id];
        if (widget?.type === 'meteo') return widget.config;
      }
    }
  }
  return null;
}

export function sombreMaintenant(mode, declencheur, meteo, systeme, date = new Date()) {
  if (mode === 'sombre') return true;
  if (mode === 'clair') return false;
  const programmeSolaire = declencheur?.mode === 'soleil';
  const sansPosition = !Number.isFinite(meteo?.lat) || !Number.isFinite(meteo?.lon);
  if (declencheur?.mode === 'horaires' || programmeSolaire && sansPosition) {
    // Les heures solaires et leur date sont civiles dans le fuseau des prévisions.
    const fuseau = programmeSolaire && meteo?.fuseau !== undefined ? meteo.fuseau : FUSEAU_DEFAUT;
    if (typeof fuseau !== 'string') return systeme;
    let format;
    try { format = formatDate('fr-FR', { ...OPTIONS_DATE, timeZone: fuseau }); }
    catch { return systeme; }
    const parties = Object.fromEntries(format.formatToParts(date).map(({ type, value }) => [type, value]));
    const aujourdHui = [parties.year, parties.month, parties.day].join('-');
    if (programmeSolaire && meteo?.jours?.[0]?.date !== aujourdHui) return systeme;
    const [debut, fin] = (programmeSolaire
      ? [meteo.details?.coucher, meteo.details?.lever]
      : [declencheur.debut, declencheur.fin])
      .map((hhmm) => typeof hhmm === 'string' && /^(?:[01]\d|2[0-3]):[0-5]\d$/.test(hhmm) ? minutes(hhmm) : NaN);
    const maintenant = Number(parties.hour) * 60 + Number(parties.minute);
    if (!Number.isFinite(debut + fin) || debut === fin) return systeme;
    return debut < fin ? maintenant >= debut && maintenant < fin : maintenant >= debut || maintenant < fin;
  }
  if (!programmeSolaire) return systeme;
  // Approximation NOAA du Soleil, calculée en UTC. Le seuil de -0,833° inclut la réfraction au lever/coucher.
  const jour = (date - Date.UTC(date.getUTCFullYear(), 0, 1)) / 86_400_000;
  const g = 2 * Math.PI * (jour - .5) / 365;
  const equation = 229.18 * (.000075 + .001868 * Math.cos(g) - .032077 * Math.sin(g) - .014615 * Math.cos(2 * g) - .040849 * Math.sin(2 * g));
  const declinaison = .006918 - .399912 * Math.cos(g) + .070257 * Math.sin(g)
    - .006758 * Math.cos(2 * g) + .000907 * Math.sin(2 * g) - .002697 * Math.cos(3 * g) + .00148 * Math.sin(3 * g);
  const soleil = (date.getUTCHours() * 60 + date.getUTCMinutes() + equation + 4 * meteo.lon) / 4 - 180;
  const phi = meteo.lat * RAD;
  const sinusAltitude = Math.sin(phi) * Math.sin(declinaison) + Math.cos(phi) * Math.cos(declinaison) * Math.cos(soleil * RAD);
  return sinusAltitude < Math.sin(-.833 * RAD);
}
