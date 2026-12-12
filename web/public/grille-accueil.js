import { COLONNES_ACCUEIL, LIGNES_ACCUEIL } from './accueil-modele.js';

export function calculerGrille(largeurVisible, hauteurVisible, { edition = false, largeur = largeurVisible } = {}) {
  const compacte = largeurVisible < 744 || hauteurVisible < 600;
  if (!compacte && !edition && hauteurVisible > largeurVisible) {
    // Conserver des paires de lignes pour les widgets, sans dépasser la grille tournée.
    const lignes = Math.min(COLONNES_ACCUEIL, 2 * Math.ceil(LIGNES_ACCUEIL * hauteurVisible / (2 * largeurVisible)));
    return { compacte, placee: true, cols: LIGNES_ACCUEIL, lignes };
  }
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

// Même recherche de place pour la grille dense et la projection ordonnée du portrait.
// Une ligne est un masque des colonnes occupées.
function placer(occupees, cols, w, h, depart, lignes = Infinity) {
  const masque = (1 << w) - 1;
  for (let n = depart; n < cols * lignes; n++) {
    const col = n % cols, lig = Math.floor(n / cols);
    if (lig + h > lignes) break;
    if (col + w > cols) continue;
    let libre = true;
    for (let l = lig; l < lig + h && libre; l++) libre = !((occupees[l] ?? 0) & (masque << col));
    if (!libre) continue;
    for (let l = lig; l < lig + h; l++) occupees[l] = (occupees[l] ?? 0) | (masque << col);
    return { col, lig };
  }
  return null;
}

const ordreLecture = (a, b) => a.lig - b.lig || a.col - b.col;

// grid-auto-flow: dense peut combler les trous depuis le début à chaque élément.
export function lignesEmpilees(elements, cols) {
  const occupees = [];
  for (const { w, h } of elements.toSorted(ordreLecture)) placer(occupees, cols, Math.min(w, cols), h, 0);
  return occupees.length;
}

export function pagesAffichees(pages, { placee, cols, lignes }, formats = () => []) {
  if (!placee || cols === COLONNES_ACCUEIL) return pages;
  return pages.flatMap(({ p, i }) => {
    // Chaque prolongement hérite de la même page source, notamment de son statut privé.
    const copies = [];
    let occupees, depart, elements;
    function nouvellePage() {
      occupees = [];
      depart = 0;
      elements = [];
      copies.push({ i, p: { ...p, elements } });
    }
    nouvellePage();
    for (const it of p.elements.toSorted(ordreLecture)) {
      let { w, h } = it;
      if (w > cols) {
        [w, h] = formats(it).filter(([a, b]) => a <= cols && b <= lignes)
          .sort(([a], [b]) => b - a)[0] ?? [cols, h];
      }
      let place = placer(occupees, cols, w, h, depart, lignes);
      if (!place) {
        nouvellePage();
        place = placer(occupees, cols, w, h, 0, lignes);
      }
      elements.push({ ...it, ...place, w, h });
      depart = place.lig * cols + place.col + w;
    }
    return copies;
  });
}
