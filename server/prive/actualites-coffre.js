export const CLE_ABONNEMENTS = 'ACTUALITES_ABONNEMENTS';
export const LIMITE_ABONNEMENTS = 512 * 1024;
const LIMITE_ENCODEE = Math.ceil(LIMITE_ABONNEMENTS / 3) * 4;
const objet = valeur => valeur !== null && typeof valeur === 'object' && !Array.isArray(valeur);
const taille = (valeur, max) => typeof valeur === 'string' && valeur.length <= max;
const entier = valeur => Number.isSafeInteger(valeur) && valeur > 0;
const bit = valeur => valeur === 0 || valeur === 1;
const idUrl = (v) => {
  if (!taille(v, 2048) || /[\u0000-\u001f\u007f]/.test(v)) return false;
  try {
    const url = new URL(v);
    return ['http:', 'https:'].includes(url.protocol) && !url.username && !url.password;
  } catch { return false; }
};

function valide(etat) {
  return objet(etat) && etat.v === 1 && Array.isArray(etat.flux) && etat.flux.length <= 100 &&
    etat.flux.every(f => objet(f) && entier(f.id) && idUrl(f.url) && taille(f.titre, 100) &&
      taille(f.categorie, 100) && bit(f.visible) && bit(f.suspendu) &&
      (f.position === null || (Number.isSafeInteger(f.position) && f.position >= 0))) &&
    new Set(etat.flux.map(f => f.id)).size === etat.flux.length &&
    new Set(etat.flux.map(f => f.url)).size === etat.flux.length &&
    Array.isArray(etat.categories) && etat.categories.length <= 100 &&
    etat.categories.every(c => objet(c) && taille(c.nom, 100) && bit(c.masquee)) &&
    new Set(etat.categories.map(c => c.nom)).size === etat.categories.length &&
    Array.isArray(etat.vues) && etat.vues.length <= 20 &&
    etat.vues.every(v => objet(v) && /^[a-f0-9]{32}$/.test(v.id ?? '') && taille(v.nom, 60) &&
      ['tous', 'non-lus', 'favoris'].includes(v.filtre) && (v.source === null || entier(v.source)) &&
      (v.categorie === null || taille(v.categorie, 100)) && taille(v.recherche, 100)) &&
    new Set(etat.vues.map(v => v.id)).size === etat.vues.length;
}

export function lireAbonnements(valeur) {
  if (typeof valeur !== 'string' || valeur.length > LIMITE_ENCODEE) return;
  const contenu = Buffer.from(valeur, 'base64');
  try {
    if (contenu.length > LIMITE_ABONNEMENTS || contenu.toString('base64') !== valeur) return;
    const etat = JSON.parse(contenu.toString('utf8'));
    if (valide(etat)) return etat;
  } catch { /* Les appelants signalent une configuration indisponible. */ }
  finally { contenu.fill(0); }
}

export const ABONNEMENTS_COFFRE = Object.freeze({ limite: LIMITE_ENCODEE, valider: lireAbonnements });
