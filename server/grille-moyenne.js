// Grille « moyenne » (décision du propriétaire, 25 novembre 2026) : en paysage, la grille d'accueil fait 12 colonnes × 6 lignes de cases de
// taille moyenne, une icône par case. Les anciennes pages (rangées sur 8 lignes) peuvent contenir des éléments sous la 6e ligne :
// ils passent sur une page « suite » ajoutée juste après leur page (même visibilité, privée ou publique), dans l'ordre de lecture.
//
// La conversion se fait une seule fois : elle est repérée par `reglages.grilleMoyenne`, posé par la validation. Elle ne touche pas aux
// pages dont un élément est illisible ou sort de la grille en largeur (la validation les refusera comme avant).
//
// Correction du 26 novembre 2026 (revue) : un élément plus haut que 6 lignes (permis par l'ancienne grille de 8 lignes et plus)
// ne tenait nulle part et disparaissait sans message. Il est désormais ramené à 6 lignes de haut (taille la plus proche qui tient
// dans son emprise d'origine), puis rangé comme les autres. Les pages « suite » créées sont notées dans `suites`
// (page d'origine → pages ajoutées) pour que la validation les ajoute aux profils qui contiennent la page d'origine.
export const COLONNES = 12;
export const LIGNES = 6;

const entier = Number.isInteger;

// Une page n'est convertie que si tous ses éléments sont lisibles ; sinon on la laisse telle quelle (la validation signalera l'erreur).
function lisible(elements, colonnes) {
  return elements.every((e) => e && typeof e === 'object' && entier(e.col) && entier(e.lig) && entier(e.w) && entier(e.h)
    && e.col >= 0 && e.lig >= 0 && e.w >= 1 && e.h >= 1 && e.col + e.w <= colonnes);
}

export function creerPlan(colonnes = COLONNES, lignes = LIGNES) {
  const occupe = new Set();
  const libre = (col, lig, w, h) => {
    if (col < 0 || lig < 0 || col + w > colonnes || lig + h > lignes) return false;
    for (let x = col; x < col + w; x++) for (let y = lig; y < lig + h; y++) if (occupe.has(x + ':' + y)) return false;
    return true;
  };
  const poser = (col, lig, w, h) => { for (let x = col; x < col + w; x++) for (let y = lig; y < lig + h; y++) occupe.add(x + ':' + y); };
  const premiere = (w, h) => {
    for (let lig = 0; lig + h <= lignes; lig++) for (let col = 0; col + w <= colonnes; col++) if (libre(col, lig, w, h)) return { col, lig };
    return null;
  };
  return { libre, poser, premiere };
}

// Range les éléments dans des pages vides de colonnes × lignes, dans l'ordre donné ; renvoie la liste des pages (listes d'éléments).
function remplirPages(elements, colonnes, lignes) {
  const pages = [];
  let plan = null, courante = null;
  const ouvrir = () => { plan = creerPlan(colonnes, lignes); courante = []; pages.push(courante); };
  for (const e of elements) {
    // Garde-fou : ne peut pas arriver depuis grilleMoyenne(), car lisible() exclut une largeur trop grande et la hauteur est
    // ramenée à `lignes` avant le rangement. On garde la garde pour ne jamais boucler sur une page vide.
    if (e.w > colonnes || e.h > lignes) continue;
    if (!plan) ouvrir();
    let place = plan.premiere(e.w, e.h);
    if (!place) { ouvrir(); place = plan.premiere(e.w, e.h); }
    plan.poser(place.col, place.lig, e.w, e.h);
    courante.push({ ...e, ...place });
  }
  return pages;
}

export function grilleMoyenne(pages, { colonnes = COLONNES, lignes = LIGNES, suites } = {}) {
  if (!Array.isArray(pages)) return pages;
  const ids = new Set(pages.map((p) => p?.id));
  const nouvelleId = (base) => {
    let id = base + '-suite', n = 2;
    while (ids.has(id)) id = base + '-suite-' + n++;
    ids.add(id);
    return id;
  };
  const resultat = [];
  for (const page of pages) {
    if (!page || !Array.isArray(page.elements) || !lisible(page.elements, colonnes)) { resultat.push(page); continue; }
    // Trop haut pour la nouvelle grille : on garde l'élément en le ramenant à la hauteur maximale (il reste dans son emprise).
    const elements = page.elements.some((e) => e.h > lignes) ? page.elements.map((e) => (e.h > lignes ? { ...e, h: lignes } : e)) : page.elements;
    const hors = elements.filter((e) => e.lig + e.h > lignes);
    if (!hors.length) { resultat.push(elements === page.elements ? page : { ...page, elements }); continue; }
    // D'abord on cherche une place libre dans la même page ; ce qui ne tient vraiment pas passe sur une page « suite ».
    const gardes = elements.filter((e) => e.lig + e.h <= lignes);
    const plan = creerPlan(colonnes, lignes);
    for (const e of gardes) plan.poser(e.col, e.lig, e.w, e.h);
    const ordonnes = [...hors].sort((a, b) => a.lig - b.lig || a.col - b.col);
    const reste = [];
    for (const e of ordonnes) {
      const place = plan.premiere(e.w, e.h);
      if (place) { plan.poser(place.col, place.lig, e.w, e.h); gardes.push({ ...e, ...place }); } else reste.push(e);
    }
    resultat.push({ ...page, elements: gardes });
    for (const elementsSuite of remplirPages(reste, colonnes, lignes)) {
      const id = nouvelleId(String(page.id ?? 'page'));
      resultat.push({ id, elements: elementsSuite, ...(page.prive === true ? { prive: true } : {}) });
      if (suites && typeof page.id === 'string') suites.set(page.id, [...(suites.get(page.id) ?? []), id]);
    }
  }
  return resultat;
}
