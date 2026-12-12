import { conteneurPetitUniquement, conteneurSansApi } from '../../web/public/services-modele.js';

// Tailles retirées du catalogue : elles étaient permises, un fichier enregistré avant peut donc
// les contenir. Au chargement seulement (lectureHistorique), elles sont ramenées à la taille permise la plus proche ; à l'écriture,
// elles restent refusées. Une taille jamais permise (fichier abîmé) reste refusée dans les deux cas.
const TAILLES_RETIREES = [
  { vise: (w) => ['prive-conteneur', 'prive-catalogue'].includes(w.type) && w.config.service === 'sonarr', tailles: [[4, 4], [4, 6]] },
  { vise: (w) => w.type === 'prive-camera', tailles: [[4, 4]] },
  { vise: (w) => w.type === 'sorties', tailles: [[2, 2], [4, 6]] },
  { vise: (w) => w.type === 'media-classement', tailles: [[4, 6]] },
  { vise: (w) => w.type === 'actualites', tailles: [[2, 2], [4, 6]] },
  { vise: (w) => w.type === 'prive-consommation', tailles: [[4, 2], [4, 4], [4, 6]] },
  { vise: (w) => w.type === 'prive-appareil' && w.config.appareil === 'appletv', tailles: [[4, 4]] },
  { vise: (w) => w.type === 'prive-conteneur' ? conteneurSansApi(w.config) || conteneurPetitUniquement(w.config)
    : w.type === 'prive-catalogue' && conteneurPetitUniquement(w.config), tailles: [[4, 2]] },
  // Disques du serveur et Synology : plus de Grand (4 × 4).
  { vise: (w) => w.type === 'disques' && ['nexus', 'synology'].includes(w.config.variante), tailles: [[4, 4]] },
  // Horloges à cadran, numérique et « Heure d'une ville » : plus de Moyen (4 × 2).
  { vise: (w) => w.type === 'horloge' && (w.config.style === 'ville' || ['analogique', 'analogique-sombre', 'numerique', 'ville'].includes(w.config.variante)), tailles: [[4, 2]] },
  // PlayStation : seulement Moyen (4 × 2).
  { vise: (w) => w.type === 'prive-appareil' && w.config.appareil === 'playstation', tailles: [[2, 2], [4, 4], [6, 4]] },
  // Baies du Synology : plus de Petit (2 × 2), demande du propriétaire du 26/11/2026 ; le widget passe en Moyen (4 × 2).
  { vise: (w) => (w.type === 'prive-appareil' && w.config.appareil === 'synology') || (w.type === 'disques' && w.config.variante === 'synology'), tailles: [[2, 2]] },
];
// Nouvelle taille d'un widget (ou des membres d'une pile, qui partagent la même taille) dont la taille a été retirée ; null sinon.
// D'abord la plus grande taille permise qui tient dans l'emprise d'origine (aucun voisin touché), sinon la plus petite taille permise.
export function tailleDeRemplacement(widgets, w, h, formatsDuWidget) {
  const fautifs = widgets.filter((widget) => widget && formatsDuWidget(widget) && !formatsDuWidget(widget).some(([x, y]) => x === w && y === h));
  if (!fautifs.length || !fautifs.every((widget) => TAILLES_RETIREES.some((r) => r.vise(widget) && r.tailles.some(([x, y]) => x === w && y === h)))) return null;
  const listes = widgets.filter((widget) => widget && formatsDuWidget(widget)).map(formatsDuWidget);
  const permises = listes[0].filter(([x, y]) => listes.every((l) => l.some(([a, b]) => a === x && b === y)));
  const aire = ([x, y]) => x * y;
  const dedans = permises.filter(([x, y]) => x <= w && y <= h).sort((a, b) => aire(b) - aire(a));
  return dedans[0] ?? permises.toSorted((a, b) => aire(a) - aire(b))[0] ?? null;
}
