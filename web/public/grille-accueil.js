// Dimensions de la grille d’accueil, en pixels CSS.
// echelle : réduction portrait déjà appliquée à la racine. Le nombre de colonnes se décide sur la largeur VISIBLE (CSS × échelle) :
// sinon, une fois la page réduite, sa largeur CSS grandit (699 px → 895 px), on passait de 4 à 8 colonnes, la grille tenait,
// la réduction était annulée, on revenait à 4 colonnes… la page bougeait sans cesse (boucle vue le 26/11/2026).
export function calculerGrille(largeur, hauteur, hauteurPages, lignesUtilisees = 0, echelle = 1) {
  const visible = largeur * echelle;
  const portrait = visible >= 900 && hauteur >= 1.4 * largeur;
  const debout = hauteur > largeur && visible < 1400;
  // Format de référence 1280 × 800 (décision du propriétaire, 25 novembre 2026) : en paysage, 12 colonnes sur 6 lignes de cases moyennes
  // (76 px) espacées de 20 px, une icône par case, quelle que soit la taille de l'écran ; la grille ne grossit pas, un grand écran laisse du
  // vide sur les côtés, et sous 1280 × 800 toute la page est réduite (voir accessibilite.js). Un widget moyen (4 × 2) gagne de la place :
  // 364 × 172 px au lieu de 292 × 140.
  const cols = portrait ? 8 : debout ? (visible >= 760 ? 8 : 4) : visible >= 900 ? 12 : visible >= 760 ? 8 : 4;
  const placee = portrait || cols >= 10;
  const lignes = portrait ? Math.max(14, Math.min(16, lignesUtilisees)) : 6;
  // Écart entre cases : 20 px, soit 17 à 26 % d’une case, comme entre les widgets de l’accueil iPad (Apple : 120 + 20 + 120 = 260 pt
  // sur iPad mini). Seul le portrait à 14 lignes, réglé sur la hauteur d’un grand écran vertical, garde 12 px.
  const gap = portrait ? 12 : 20;
  const plafond = { 4: 96, 8: 140, 12: 76 }[cols];
  let cell = Math.max(40, Math.min(plafond, (largeur - 40 - (cols - 1) * gap) / cols));
  if (placee) {
    const disponible = Math.floor((hauteurPages - 64 - (lignes - 1) * gap) / lignes);
    cell = Math.max(44, Math.min(cell, disponible));
  }
  return { portrait, placee, cols, lignes, cell, gap };
}

export function projeterPage(elements, cols) {
  if (elements.every((it) => it.col + it.w <= cols)) return elements;
  const ordonnes = elements.toSorted((a, b) => a.lig - b.lig || a.col - b.col);
  const places = Array(ordonnes.length).fill(null);
  const occupees = [];

  function placer(i, col, lig) {
    const element = ordonnes[i], w = Math.min(element.w, cols);
    if (col + w > cols) return false;
    const masque = ((1 << w) - 1) << col;
    for (let l = lig; l < lig + element.h; l++) if (occupees[l] & masque) return false;
    for (let l = lig; l < lig + element.h; l++) occupees[l] = (occupees[l] ?? 0) | masque;
    places[i] = { ...element, col, lig, w };
    return true;
  }

  // Garder d’abord les coordonnées déjà utilisables, dont celles enregistrées en portrait.
  ordonnes.forEach(({ col, lig, w }, i) => { if (col + w <= cols) placer(i, col, lig); });
  ordonnes.forEach(({ lig, w }, i) => { if (w > cols) placer(i, 0, lig); });
  for (const [i, place] of places.entries()) {
    if (place) continue;
    for (let depart = 0; ; depart++) {
      if (placer(i, depart % cols, Math.floor(depart / cols))) break;
    }
  }
  return places;
}

const empreinte = (elements) => JSON.stringify(elements.map(({ type, id, col, lig, w, h }) => [type, id, col, lig, w, h]).sort());

export function preparerEditionPortrait(modele, cols) {
  const pages = new Map(), tailles = new WeakMap();
  for (const page of modele.pages) {
    const origine = page.elements;
    const projetes = projeterPage(origine, cols);
    if (projetes === origine) continue;
    const ordonnes = origine.toSorted((a, b) => a.lig - b.lig || a.col - b.col);
    projetes.forEach((it, i) => { if (it.w !== ordonnes[i].w) tailles.set(it, { w: ordonnes[i].w, h: it.h, affichee: it.w }); });
    pages.set(page.id, { origine, projetes: empreinte(projetes) });
    page.elements = projetes;
  }
  return { pages, tailles };
}

// Les modifications de réglages et les pages intactes conservent leurs placements d’origine.
// En déplaçant un widget large, son format d’origine reste valable sur la grille canonique.
export function restituerEditionPortrait(modele, edition) {
  if (!edition) return modele;
  const { pages, tailles } = edition;
  return { ...modele, pages: modele.pages.map((page) => {
    const avant = pages.get(page.id);
    if (avant?.projetes === empreinte(page.elements)) return { ...page, elements: avant.origine };
    return { ...page, elements: page.elements.map((it) => {
      const taille = tailles.get(it);
      return taille && it.w === taille.affichee && it.h === taille.h ? { ...it, w: taille.w } : it;
    }) };
  }) };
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

// Tablette debout (8 colonnes réempilées) : la case suit aussi la hauteur, pour que la page la plus haute tienne au-dessus
// des points et du Dock sans défilement (revue du 8 décembre 2026). 5 % de marge laissent la réduction de page au repos.
export function plafonnerCelluleDebout(grille, hauteurPages, lignes) {
  if (grille.placee || grille.cols < 8 || !(lignes > 0) || !(hauteurPages > 0)) return grille;
  const hauteur = Math.floor((hauteurPages * .95 - 64 - (lignes - 1) * grille.gap) / lignes);
  return hauteur < grille.cell ? { ...grille, cell: Math.max(44, hauteur) } : grille;
}

// Contenu des widgets : dessiné pour un petit widget de 140 px. Sur la grille moyenne et sur la tablette debout (8 colonnes
// réempilées), il grandit avec la case pour remplir le widget, sans grands vides (revue du 8 décembre 2026).
export function facteurContenuWidget({ cell, cols, placee, gap = 12 }) {
  if (cols === 12 || (!placee && cols >= 8)) return Math.max(1, Math.round((2 * cell + gap) / 140 * 100) / 100);
  return placee ? Math.max(1, Math.round(cell / 72 * 100) / 100) : 1;
}
