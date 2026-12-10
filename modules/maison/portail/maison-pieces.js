export function iconePiece(nom = '') {
  const piece = nom.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase();
  if (/chambre|chevet|lit/.test(piece)) return 'lit';
  if (/bain|douche|toilette|salle d'eau/.test(piece)) return 'eau';
  if (/cuisine/.test(piece)) return 'cuisine';
  if (/salon|sejour/.test(piece)) return 'salon';
  if (/bureau|atelier/.test(piece)) return 'bureau';
  return 'maison';
}

// Caméras (#510) : choisit le nombre de colonnes qui donne les plus grandes tuiles 16:9 sans dépasser
// la place disponible, pour que la grille tienne sur un écran sans défilement ni grande zone vide.
// La tuile s'allonge ensuite jusqu'au 4:3 si la hauteur le permet (l'aperçu est recadré, le direct reste entier).
export function dispositionCameras({ nombre = 0, largeur = 0, hauteur = 0, ecart = 16, ratio = 16 / 9, ratioMin = 4 / 3 } = {}) {
  if (!(nombre > 0) || !(largeur > 0) || !(hauteur > 0)) return { colonnes: 1, lignes: Math.max(0, nombre | 0), largeur: null, hauteur: null };
  let meilleure = null;
  for (let colonnes = 1; colonnes <= nombre; colonnes++) {
    const lignes = Math.ceil(nombre / colonnes);
    const parLargeur = (largeur - (colonnes - 1) * ecart) / colonnes;
    const parHauteur = (hauteur - (lignes - 1) * ecart) / lignes * ratio;
    const taille = Math.min(parLargeur, parHauteur);
    if (taille > 0 && (!meilleure || taille > meilleure.largeur + .5)) {
      meilleure = { colonnes, lignes, largeur: taille, hauteur: Math.min((hauteur - (lignes - 1) * ecart) / lignes, taille / ratioMin) };
    }
  }
  return meilleure ?? { colonnes: 1, lignes: nombre, largeur: null, hauteur: null };
}

export function dispositionCamerasAjustee({ largeurEcran, ...mesures }) {
  const disposition = dispositionCameras(mesures);
  // Le format téléphone reprend le seuil de largeur utilisé dans la vue Maison.
  const largeurMin = largeurEcran <= 600 ? 200 : 0;
  return disposition.largeur && disposition.largeur >= largeurMin ? disposition : null;
}

export function hauteurDisponibleCameras(contenu, grille) {
  // Les positions mesurées à l’écran sont ramenées en pixels CSS, puis corrigées du défilement.
  const cadre = contenu.getBoundingClientRect();
  const echelle = cadre.height / contenu.offsetHeight || 1;
  return contenu.clientHeight - (grille.getBoundingClientRect().top - cadre.top) / echelle - contenu.scrollTop
    - parseFloat(getComputedStyle(contenu).paddingBottom || '0');
}

// L'ordre affiché ne dépend pas de l'ordre d'arrivée des réponses : liste du serveur, imprimante juste après la chambre.
export function ordonnerCameras(ids = [], imprimante = null) {
  const ordre = [...ids];
  if (imprimante !== null && imprimante !== undefined) {
    const chambre = ordre.indexOf('chambre');
    ordre.splice(chambre < 0 ? ordre.length : chambre + 1, 0, imprimante);
  }
  return ordre;
}

export function resumeAppleTv(donnees) {
  const valeurs = new Map((donnees?.valeurs ?? []).map(({ libelle, valeur }) => [libelle, valeur]));
  const titre = valeurs.get('En cours') || valeurs.get('Lecture');
  const app = valeurs.get('App');
  const etat = valeurs.get('État');
  return { titre, app, etat };
}
