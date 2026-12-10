// Choix « Cartes / Liste » d’Actualités : préférence d’affichage propre à ce navigateur, comme l’ouverture des apps.
// Le widget (portail/widgets/actualites.js) lit le même choix et suit le même événement.
const CLE = 'iportail-actualites-affichage';
export const EVENEMENT_AFFICHAGE = 'actualites-affichage';

export function lireAffichage() {
  try { return localStorage.getItem(CLE) === 'liste' ? 'liste' : 'cartes'; } catch { return 'cartes'; }
}

export function memoriserAffichage(valeur) {
  const choix = valeur === 'liste' ? 'liste' : 'cartes';
  try { localStorage.setItem(CLE, choix); } catch { /* le choix reste valable pour cette ouverture seulement */ }
  dispatchEvent(new CustomEvent(EVENEMENT_AFFICHAGE, { detail: choix }));
  return choix;
}
