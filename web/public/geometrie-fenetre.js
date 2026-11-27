const borner = (n, min, max) => Math.max(min, Math.min(max, Math.round(n)));

export function bornerFenetre(cadre, { largeur, hauteur }) {
  if (!cadre || !['x', 'y', 'w', 'h'].every((cle) => Number.isFinite(cadre[cle]))) return null;
  const w = borner(cadre.w, Math.min(320, largeur), largeur);
  const h = borner(cadre.h, Math.min(220, hauteur), hauteur);
  return { x: borner(cadre.x, 0, largeur - w), y: borner(cadre.y, 0, hauteur - h), w, h };
}

export function modifierFenetre(cadre, geste, dx, dy, ecran) {
  const { x, y, w, h } = bornerFenetre(cadre, ecran);
  if (geste === 'deplacer') return bornerFenetre({ x: x + dx, y: y + dy, w, h }, ecran);
  const minW = Math.min(320, ecran.largeur), minH = Math.min(220, ecran.hauteur);
  const gauche = geste.includes('o') ? borner(x + dx, 0, x + w - minW) : x;
  const haut = geste.includes('n') ? borner(y + dy, 0, y + h - minH) : y;
  const droite = geste.includes('e') ? borner(x + w + dx, x + minW, ecran.largeur) : x + w;
  const bas = geste.includes('s') ? borner(y + h + dy, y + minH, ecran.hauteur) : y + h;
  return { x: gauche, y: haut, w: droite - gauche, h: bas - haut };
}
