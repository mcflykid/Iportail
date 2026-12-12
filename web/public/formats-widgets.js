// Formats communs à la validation, à l’éditeur et à la Boutique pour ces widgets.
export const FORMATS_WIDGETS = {
  sorties: [[4, 2], [4, 4]],
  disques: [[4, 2], [2, 2]],   // pas de 4 × 4 (décision du propriétaire, 25 novembre 2026)
  'media-recents': [[4, 4], [2, 2], [4, 2], [4, 6]],
  'media-livres': [[4, 4], [2, 2], [4, 2], [4, 6]],
  'media-classement': [[4, 4], [4, 2]],
  'media-historique': [[4, 2], [2, 2], [4, 4]],
  'prive-camera': [[4, 2], [2, 2]],
  actualites: [[4, 2], [4, 4]],
  'prive-consommation': [[2, 2]],
  musique: [[4, 4], [2, 2], [4, 2]],
};

// Seule source des noms de taille (menu contextuel, panneaux et galerie de l'éditeur). Dans l'ordre : Petit, Moyen, Grand, Énorme.
// « Énorme » couvre aussi le 6 × 4 des widgets Synology, leur plus grand format : aucun widget ne propose 4 × 6 et 6 × 4 à la fois.
export const NOMS_TAILLES = ['Petit', 'Moyen', 'Grand', 'Énorme'];
const NOM_PAR_FORMAT = { '2×2': 'Petit', '4×2': 'Moyen', '4×4': 'Grand', '4×6': 'Énorme', '6×4': 'Énorme' };
export const libelleTaille = (w, h) => NOM_PAR_FORMAT[`${w}×${h}`] ?? `${w}×${h}`;
// Du plus petit au plus grand (les listes de formats commencent par la taille par défaut, pas par la plus petite).
export const trierTailles = (formats) => formats.toSorted(([a, b], [c, d]) => a * b - c * d);

// Pictogramme à l'échelle de la grille : une case = 5 unités dans un carré de 6 × 6 cases, pour comparer les tailles d'un coup d'œil.
// Pas d'import de dom.js : le serveur lit aussi ce fichier.
export function iconeTaille(w, h) {
  const creer = (nom, attributs) => {
    const n = document.createElementNS('http://www.w3.org/2000/svg', nom);
    for (const [cle, valeur] of Object.entries(attributs)) n.setAttribute(cle, String(valeur));
    return n;
  };
  const icone = creer('svg', { class: 'icone-taille', viewBox: '0 0 30 30', 'aria-hidden': 'true', focusable: 'false' });
  icone.append(creer('rect', { x: (30 - 5 * w) / 2 + 1, y: (30 - 5 * h) / 2 + 1, width: 5 * w - 2, height: 5 * h - 2, rx: 2.5 }));
  return icone;
}
