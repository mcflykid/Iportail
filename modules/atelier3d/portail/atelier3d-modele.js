/*
 * Adaptation de `spoolColors` dans Anycubic Cloud Page Next,
 * `interface/js/workshop-ace.mjs` (GPL-3.0-or-later, licence dans le dépôt).
 * Le portail reçoit maintenant une couleur hexadécimale normalisée, mais garde
 * aussi la lecture des triplets RGB pour les anciennes réponses de l’ACE.
 * Les correspondances SKU/couleur reprennent les données PLA Basic de
 * `interface/js/filament-profiles-data.mjs`; `apparenceFilament` reprend son
 * choix de teinte fabricant ou approchée sans inclure les fiches de pilotage.
 */
const FILAMENTS = new Map([
  ['AHPLCL-105', ['Clear', null, null, 'clear']],
  ['AHPLGY-105', ['Texture Grey', '#75787B']],
  ['AHPLBW-105', ['White', '#EFF0F1']], ['AHPLBW-106', ['White', '#EFF0F1']],
  ['HPL18-106', ['Tropical Turquoise', '#009CBD']], ['AHPLBW-107', ['White', '#EFF0F1']],
  ['AHPLBK-105', ['Black', '#212721']], ['AHPLGY-107', ['Texture Grey', '#75787B']],
  ['AHPLRR-105', ['Red', '#CE3845']], ['AHPLTE-107', ['Texture Red', '#EF3340']],
  ['AHPLLB-105', ['Beige', '#D4B996']], ['AHPLMP-107', ['Mia Pink', '#FAD6C6']],
  ['AHPLMH-107', ['Mia White', '#F1E9E0']], ['AHPLDB-105', ['Blue', '#003594']],
  ['HPL18-107', ['Tropical Turquoise', null, '#0DA4E1']], ['AHPLVY-105', ['Yellow', '#F3E500']],
  ['HPL19-106', ['Spring Leaf', null, '#7EAB4C']], ['HPL19-107', ['Spring Leaf', null, '#7EAB4C']],
  ['AHPLCG-105', ['Green', '#009639']], ['AHPLOG-107', ['Olive Green', '#658946']],
  ['AHPLVO-105', ['Orange', '#FF7F32']], ['AHPLCL-107', ['Clear', null, null, 'clear']],
  ['AHPLPO-105', ['Purple', '#6A6DCD']], ['AHPLCY-105', ['Cyan', '#23A3C7']],
  ['HPL17-107', ['Interstellar Violet', null, '#595D8D']], ['AHPLBR-105', ['Brown', '#927968']],
  ['AHPLGE-106', ['Grey', '#B1B3B3']], ['AHPLLE-107', ['Light Grey', '#DAD9DB']],
  ['AHPLBY-107', ['Blue Grey', '#768692']], ['AHPLSP-105', ['Pink', '#FF8DA1']],
  ['AHPLMG-105', ['Magenta', '#CF4F80']], ['AHPLBZ-105', ['Bronze', '#7C4D3A']],
  ['AHPLSL-105', ['Texture Silver', '#8A8D8F']], ['AHPLGD-107', ['Gold', '#FFB81C']],
  ['HPL16-108', ['Peach Pink', '#FFC196']],
]);

function apparenceFilament({ hex, approximateHex, finish, halo } = {}) {
  const color = hex ?? approximateHex;
  return { color, approximate: !hex && Boolean(approximateHex), finish: finish ?? (color ? 'solid' : 'unknown'), halo };
}

function hexValide(valeur) { return typeof valeur === 'string' && /^#[0-9a-f]{6}$/i.test(valeur) ? valeur.toUpperCase() : null; }

export function couleursBobine(couleur) {
  if (typeof couleur === 'string') return hexValide(couleur) ? [hexValide(couleur)] : [];
  const couleurs = [];
  if (Array.isArray(couleur)) {
    for (let offset = 0; offset + 2 < couleur.length; offset += 3) {
      const rgb = couleur.slice(offset, offset + 3);
      if (!rgb.every((valeur) => Number.isInteger(valeur) && valeur >= 0 && valeur <= 255)) break;
      couleurs.push('#' + rgb.map((valeur) => valeur.toString(16).padStart(2, '0')).join('').toUpperCase());
    }
  }
  return [...new Set(couleurs)];
}

export function normaliserBobine(bobine) {
  if (!bobine || typeof bobine !== 'object' || Array.isArray(bobine)) return null;
  const vide = bobine.spool_loaded === false;
  const restant = typeof bobine.remaining_percent === 'number' && Number.isFinite(bobine.remaining_percent)
    && bobine.remaining_percent >= 0 && bobine.remaining_percent <= 100 ? bobine.remaining_percent : null;
  const variante = typeof bobine.filament_sku === 'string' ? FILAMENTS.get(bobine.filament_sku) : null;
  const apparence = variante ? apparenceFilament({ hex: variante[1], approximateHex: variante[2], finish: variante[3] }) : null;
  const couleur = vide ? null : apparence?.color ?? couleursBobine(bobine.color)[0] ?? null;
  return {
    slot: Number.isInteger(bobine.display_slot) && bobine.display_slot > 0 ? bobine.display_slot
      : Number.isInteger(bobine.slot) && bobine.slot > 0 ? bobine.slot : null,
    vide,
    matiere: vide ? 'Vide' : typeof bobine.material_type === 'string' ? bobine.material_type : 'Non renseigné',
    couleur,
    nomCouleur: vide ? null : variante?.[0] ?? null,
    couleurApprochee: apparence?.approximate ?? false,
    restant: vide ? null : restant,
  };
}
