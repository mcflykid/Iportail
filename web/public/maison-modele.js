// Petites transformations communes à l’app Maison, faciles à vérifier sans serveur.
const ordreFr = new Intl.Collator('fr', { sensitivity: 'base' });

export function reglerCurseur(valeur, min, max) {
  const nombre = Number(valeur);
  return Number.isFinite(nombre) ? Math.max(min, Math.min(max, Math.round(nombre))) : min;
}

export function libelleEtatLumiere(lampe = {}) {
  if (lampe.etat === 'indisponible') return 'Indisponible';
  if (lampe.etat !== 'on') return 'Éteinte';
  return Number.isFinite(lampe.luminosite) ? `Allumée · ${reglerCurseur(lampe.luminosite, 1, 100)} %` : 'Allumée';
}

// Cause lisible d'une lampe indisponible (« Lampe hors tension », « Pont Hue injoignable »…), vide sinon.
export const libelleCauseLumiere = (lampe = {}) =>
  lampe.etat === 'indisponible' && typeof lampe.cause === 'string' ? lampe.cause : '';

export function grouperLumieresParPiece(lampes = []) {
  const pieces = new Map();
  for (const lampe of lampes) {
    const nom = typeof lampe.piece === 'string' && lampe.piece.trim() ? lampe.piece.trim() : 'Autres';
    if (!pieces.has(nom)) pieces.set(nom, []);
    pieces.get(nom).push(lampe);
  }
  return [...pieces].map(([nom, liste]) => ({ nom, lampes: liste.sort((a, b) => ordreFr.compare(a.nom || '', b.nom || '')) }))
    .sort((a, b) => (a.nom === 'Autres' ? 1 : b.nom === 'Autres' ? -1 : ordreFr.compare(a.nom, b.nom)));
}

// Scènes favorites : suites de commandes sur les lumières déjà connues (aucune nouvelle capacité côté serveur).
export const SCENES = Object.freeze([
  { id: 'allumer', nom: 'Tout allumer' },
  { id: 'soiree', nom: 'Soirée' },
  { id: 'eteindre', nom: 'Tout éteindre' },
]);
// Renvoie la liste des commandes à envoyer : on ne touche jamais une lumière indisponible, ni une déjà dans le bon état.
export function planScene(id, lampes = []) {
  const commandes = [];
  for (const lampe of lampes) {
    if (lampe.etat === 'indisponible') continue;
    const voulue = id === 'eteindre' ? 'off' : 'on';
    if ((lampe.etat === 'on' ? 'on' : 'off') !== voulue) commandes.push({ lampe, action: 'basculer' });
    if (id === 'soiree' && lampe.capacites?.luminosite && lampe.luminosite !== 30) commandes.push({ lampe, action: 'luminosite', valeur: 30 });
  }
  return commandes;
}
