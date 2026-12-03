import { creerClient } from './http.js';

const CHEMIN_IMAGE = /^\/library\/metadata\/[0-9]+\/(?:thumb|art)\/[0-9]+$/;

export function creerPlex(env) {
  const ouvrir = creerClient(env.PLEX_URL, env.PLEX_TOKEN_FILE, env.PLEX_TOKEN);
  if (!ouvrir) return null;

  return {
    nom: 'plex',
    async lister() {
      const client = await ouvrir();
      const cheminListe = '/library/recentlyAdded?X-Plex-Container-Start=0&X-Plex-Container-Size=8';
      const reponse = await client.json(cheminListe, {
        headers: { 'X-Plex-Token': client.secret },
      }, AbortSignal.timeout(4000));
      const conteneur = reponse?.MediaContainer;
      const medias = conteneur?.Metadata;
      if (conteneur?.size === 0 && medias === undefined) return { elements: [], secret: client.secret };
      if (!Array.isArray(medias)) throw new Error('Liste Plex invalide');

      const elements = medias.slice(0, 8).map((media) => {
        let titre = media?.title;
        let sousTitre = media?.year;
        if (media?.type === 'season' && typeof media.parentTitle === 'string' && media.parentTitle.trim()) {
          titre = media.parentTitle;
          sousTitre = Number.isInteger(media.index) && media.index >= 0 ? `Saison ${media.index}` : media.title;
        } else if (typeof media?.grandparentTitle === 'string' && media.grandparentTitle.trim() && titre) {
          titre = `${media.grandparentTitle} · ${titre}`;
        }
        const chemins = [media?.thumb, media?.parentThumb, media?.grandparentThumb, media?.art];
        const chemin = chemins.find((valeur) => typeof valeur === 'string' && CHEMIN_IMAGE.test(valeur));
        return { titre, sousTitre, chemin };
      });
      return { elements, secret: client.secret };
    },
    async image(chemin) {
      if (!CHEMIN_IMAGE.test(chemin)) return null;
      const client = await ouvrir();
      const params = new URLSearchParams({ url: chemin, width: '320', height: '480', minSize: '1' });
      return client.image(`/photo/:/transcode?${params}`, { headers: { 'X-Plex-Token': client.secret } });
    },
  };
}
