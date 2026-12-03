import { createHmac, randomBytes } from 'node:crypto';
import { cheminPlex } from './plex.js';

export function creerImages(plex) {
  const cle = randomBytes(32);
  const references = new Map();
  const enCours = new Map();
  const cache = new Map();
  let octets = 0;

  function retirer(id) {
    octets -= cache.get(id).image?.octets.length ?? 0;
    cache.delete(id);
  }

  function referencer(chemin, format = 'affiche') {
    if (!plex || !cheminPlex(chemin) || !['affiche', 'fond'].includes(format)) return null;
    const id = createHmac('sha256', cle).update(format).update(':').update(chemin).digest('hex').slice(0, 24);
    references.delete(id);
    references.set(id, { chemin, format, expiration: Date.now() + 300_000 });
    if (references.size > 128) references.delete(references.keys().next().value);
    return id;
  }

  async function charger(id, { chemin, format }) {
    const image = await plex.image(chemin, format).catch(() => null);
    cache.set(id, { image, expiration: Date.now() + (image ? 300_000 : 5000) });
    octets += image?.octets.length ?? 0;
    while (cache.size > 64 || octets > 16 * 1024 * 1024) retirer(cache.keys().next().value);
    return image;
  }

  async function image(id) {
    const reference = references.get(id);
    if (!reference || reference.expiration <= Date.now()) return null;
    const entree = cache.get(id);
    if (entree?.expiration > Date.now()) return entree.image;
    if (entree) retirer(id);
    if (enCours.has(id)) return enCours.get(id);
    if (enCours.size >= 8) return null;

    const requete = charger(id, reference).finally(() => enCours.delete(id));
    enCours.set(id, requete);
    return requete;
  }

  return { referencer, image };
}
