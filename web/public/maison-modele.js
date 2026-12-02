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

export function iconePiece(nom = '') {
  const piece = nom.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase();
  if (/chambre|chevet|lit/.test(piece)) return 'lit';
  if (/bain|douche|toilette|salle d'eau/.test(piece)) return 'eau';
  if (/cuisine/.test(piece)) return 'cuisine';
  if (/salon|sejour/.test(piece)) return 'salon';
  if (/bureau|atelier/.test(piece)) return 'bureau';
  return 'maison';
}

// Pastilles de catégorie façon app Maison : résumé de l'état des lumières, et filtre au toucher.
export function resumeLumieres(lampes = []) {
  const r = { toutes: lampes.length, allumees: 0, eteintes: 0, indisponibles: 0 };
  for (const l of lampes) { if (l.etat === 'on') r.allumees++; else if (l.etat === 'indisponible') r.indisponibles++; else r.eteintes++; }
  return r;
}
export const FILTRES_LUMIERES = Object.freeze([['toutes', 'Toutes'], ['allumees', 'Allumées'], ['eteintes', 'Éteintes'], ['indisponibles', 'Indisponibles']]);
export function filtrerLumieres(lampes = [], filtre = 'toutes') {
  if (filtre === 'allumees') return lampes.filter((l) => l.etat === 'on');
  if (filtre === 'eteintes') return lampes.filter((l) => l.etat !== 'on' && l.etat !== 'indisponible');
  if (filtre === 'indisponibles') return lampes.filter((l) => l.etat === 'indisponible');
  return lampes;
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

// L'ordre affiché ne dépend pas de l'ordre d'arrivée des réponses : liste du serveur, imprimante juste après la chambre.
export function ordonnerCameras(ids = [], imprimante = null) {
  const ordre = [...ids];
  if (imprimante !== null && imprimante !== undefined) {
    const chambre = ordre.indexOf('chambre');
    ordre.splice(chambre < 0 ? ordre.length : chambre + 1, 0, imprimante);
  }
  return ordre;
}
