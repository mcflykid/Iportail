import { creerTransportPrive } from '../prive/sources/destinations.js';
import { lireJsonTransport } from '../medias/http.js';

const SOURCE = 'https://air-quality-api.open-meteo.com/v1/air-quality';

// Une seule position configurée par portail. L’adresse et le chemin restent fixes.
export function creerQualiteAir({ appeler, resoudre, https, horloge = Date.now } = {}) {
  appeler ??= creerTransportPrive(SOURCE, { publiqueSeulement: true, resoudre, https });
  let cache, enCours;
  return async function lire({ lat, lon } = {}) {
    if (!Number.isFinite(lat) || Math.abs(lat) > 90 || !Number.isFinite(lon) || Math.abs(lon) > 180) return null;
    const cle = `${lat},${lon}`;
    if (cache?.cle === cle && horloge() < cache.expire) return cache.indice;
    enCours ??= (async () => {
      const url = new URL(SOURCE);
      url.search = new URLSearchParams({ latitude: lat, longitude: lon, current: 'european_aqi', forecast_days: '1' });
      let indice = null;
      try {
        const reponse = await lireJsonTransport(appeler, url.href, {}, AbortSignal.timeout(3000));
        const valeur = reponse?.current?.european_aqi;
        if (Number.isFinite(valeur) && valeur >= 0) indice = valeur;
      } catch { /* Carte facultative : elle disparaît si la donnée manque. */ }
      cache = { cle, indice, expire: horloge() + 15 * 60_000 };
    })().finally(() => { enCours = null; });
    await enCours;
    return cache?.cle === cle ? cache.indice : null;
  };
}
