import { el } from './dom.js';

// Images servies par identifiant opaque (avatars, miniatures d'articles) : un identifiant expiré répond 404.
// On le retient pour la durée de la page afin de ne pas le redemander à chaque rafraîchissement ; l'appelant garde
// son repli (initiale, fond neutre) quand la fonction renvoie null (#878).
const imagesAbsentes = new Set();
export function imageSiDisponible(url, attrs = {}, { auEchec, memoriserEchec = true } = {}) {
  if (imagesAbsentes.has(url)) return null;
  const n = el('img', { alt: '', decoding: 'async', ...attrs, src: url });
  n.addEventListener('error', () => {
    if (memoriserEchec) {
      if (imagesAbsentes.size >= 500) imagesAbsentes.delete(imagesAbsentes.values().next().value);
      imagesAbsentes.add(url);
    }
    if (auEchec) auEchec(n);
    else n.remove();
  }, { once: true });
  return n;
}
