export const LONGUEUR_RESUME = 280;

export function normaliserRecherche(texte) {
  return texte.normalize('NFD').replace(/\p{M}/gu, '').toLowerCase();
}

export function termeRecherche(texte = '') {
  if (typeof texte !== 'string' || texte.length > 100 || texte.includes('\0')) {
    throw Object.assign(new Error('Recherche invalide.'), { statut: 400 });
  }
  return normaliserRecherche(texte.trim());
}

export function motifRecherche(terme) {
  return '%' + terme.replace(/[\\%_]/g, '\\$&') + '%';
}
