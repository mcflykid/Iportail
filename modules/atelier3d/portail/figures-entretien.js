// Figures du guide d’entretien : SVG construits par nœuds (aucun HTML injecté), à la couleur du texte courant, donc
// lisibles en clair comme en sombre. Chaque figure porte un titre accessible ; le texte de l’étape reste la source.
import { svg } from '/app/socle.js';
import { FIGURES } from './figures-entretien-formes.js';

let compteur = 0;

export function figureEntretien(id) {
  const figure = FIGURES[id];
  if (!figure) return null;
  const [titre, formes] = figure;
  const idTitre = 'atelier3d-figure-' + ++compteur;
  return svg('svg', { viewBox: '0 0 160 100', class: 'atelier3d-figure', role: 'img', 'aria-labelledby': idTitre, focusable: 'false' },
    svg('title', { id: idTitre, texte: titre }),
    formes.map(({ e, c, ...attributs }) => svg(e, { class: c.split(' ').map(n => 'fg-' + n).join(' '), ...attributs })));
}
