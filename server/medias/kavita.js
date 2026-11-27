import { creerClient } from './http.js';

const CHEMIN_IMAGE = /^\/api\/Image\/series-cover\?seriesId=[1-9][0-9]*$/;
const PAGE = 'pageNumber=1&pageSize=8';

async function listerPage(client, route, options, signal) {
  const reponse = await client.json(`/api/Series/${route}`, options, signal);
  if (!Array.isArray(reponse)) throw new Error('Liste Kavita invalide');
  return reponse.slice(0, 8);
}

async function auteurs(client, serieId, headers, signal) {
  try {
    const metadata = await client.json(`/api/Series/metadata?seriesId=${serieId}`, { headers }, signal);
    if (!Array.isArray(metadata?.writers)) return '';
    return metadata.writers
      .slice(0, 8)
      .map((personne) => personne?.name)
      .filter((nom) => typeof nom === 'string' && nom.trim())
      .join(', ');
  } catch {
    // Une fiche indisponible ne masque pas le livre dans le carrousel.
    return '';
  }
}

export function creerKavita(env) {
  const ouvrir = creerClient(env.KAVITA_URL, env.KAVITA_KEY_FILE, env.KAVITA_KEY);
  if (!ouvrir) return null;

  return {
    nom: 'kavita',
    async lister() {
      const client = await ouvrir();
      const headers = { 'x-api-key': client.secret };
      const signal = AbortSignal.timeout(4000);
      const options = {
        method: 'POST',
        headers: { ...headers, 'content-type': 'application/json' },
        body: '{}',
      };
      let series = await listerPage(client, `on-deck?libraryId=0&${PAGE}`, options, signal);
      if (series.length === 0) {
        series = await listerPage(client, `recently-added-v2?${PAGE}`, options, signal);
      }

      const elements = await Promise.all(series.map(async (serie) => {
        const titre = typeof serie?.localizedName === 'string' && serie.localizedName.trim()
          ? serie.localizedName : serie?.name;
        const id = serie?.id;
        if (!Number.isSafeInteger(id) || id <= 0) return { titre };
        return {
          titre,
          sousTitre: await auteurs(client, id, headers, signal),
          chemin: serie.hasCoverImage === false ? null : `/api/Image/series-cover?seriesId=${id}`,
        };
      }));
      return { elements, secret: client.secret };
    },
    async image(chemin) {
      if (!CHEMIN_IMAGE.test(chemin)) return null;
      const client = await ouvrir();
      return client.image(chemin, { headers: { 'x-api-key': client.secret } });
    },
  };
}
