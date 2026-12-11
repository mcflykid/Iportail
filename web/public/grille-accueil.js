import { COLONNES_ACCUEIL, LIGNES_ACCUEIL } from './accueil-modele.js';

export function calculerGrille(largeurVisible, hauteurVisible, { edition = false, largeur = largeurVisible } = {}) {
  const compacte = largeurVisible < 744 || hauteurVisible < 600;
  if (!compacte || edition) return { compacte, placee: true, cols: COLONNES_ACCUEIL, lignes: LIGNES_ACCUEIL };

  // La consultation compacte conserve le réempilement et les cases carrées.
  const cols = largeurVisible >= 760 ? 8 : 4;
  const gap = 20;
  const cell = Math.max(40, Math.min(cols === 8 ? 140 : 96, (largeur - 40 - (cols - 1) * gap) / cols));
  return { compacte, placee: false, cols, cell, gap };
}

export function placementAffiche({ col, lig, w, h }, { placee, cols }) {
  return placee
    ? { gridColumn: `${col + 1} / span ${w}`, gridRow: `${lig + 1} / span ${h}` }
    : { gridColumn: `span ${Math.min(w, cols)}`, gridRow: `span ${h}` };
}

// Les pistes calculées sont en pixels CSS de la page. Pour un geste, on passe les deux axes
// et leurs écarts dans le repère du pointeur, y compris quand seul le zoom de la racine change.
export function mesuresPistes(style, zoom = 1) {
  return {
    largeur: parseFloat(style.gridTemplateColumns) * zoom,
    hauteur: parseFloat(style.gridTemplateRows) * zoom,
    ecartX: parseFloat(style.columnGap) * zoom,
    ecartY: parseFloat(style.rowGap) * zoom,
  };
}

export function empreinteGrille(w, h, { largeur, hauteur, ecartX, ecartY }) {
  return { largeur: w * largeur + (w - 1) * ecartX, hauteur: h * hauteur + (h - 1) * ecartY };
}

export function facteurContenuWidget(pistes) {
  // Le petit widget est dessiné pour 140 px. Le plus court des deux axes limite le contenu.
  const { largeur, hauteur } = empreinteGrille(2, 2, pistes);
  return Math.round(Math.min(largeur, hauteur) / 140 * 100) / 100;
}

// Nombre de lignes qu’occupe une page dont les éléments se réempilent (grille CSS « dense », dans l’ordre lig puis col).
// Simule exactement grid-auto-flow: dense : chaque élément prend la première place libre en partant du haut.
export function lignesEmpilees(elements, cols) {
  const occupees = [];
  let lignes = 0;
  for (const { w: largeur, h } of elements.toSorted((a, b) => a.lig - b.lig || a.col - b.col)) {
    const w = Math.min(largeur, cols), masque = (1 << w) - 1;
    for (let depart = 0; ; depart++) {
      const col = depart % cols, lig = Math.floor(depart / cols);
      if (col + w > cols) continue;
      let libre = true;
      for (let l = lig; l < lig + h && libre; l++) libre = !((occupees[l] ?? 0) & (masque << col));
      if (!libre) continue;
      for (let l = lig; l < lig + h; l++) occupees[l] = (occupees[l] ?? 0) | (masque << col);
      lignes = Math.max(lignes, lig + h);
      break;
    }
  }
  return lignes;
}
