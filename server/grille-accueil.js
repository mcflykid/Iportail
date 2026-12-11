import { COLONNES_ACCUEIL, LIGNES_ACCUEIL } from '../web/public/accueil-modele.js';
import { creerPlan } from './grille-moyenne.js';

export function bornerHauteurHistorique(element, formats, avertir, signaler) {
  const { id, w, h } = element;
  if (h <= LIGNES_ACCUEIL) return element;
  if (formats.some(liste => liste && !liste.some(([x, y]) => x === w && y === LIGNES_ACCUEIL))) {
    signaler(`Le format historique de ${id} ne tient pas dans la grille d’accueil.`);
  } else {
    avertir(`${id} passe de ${w} × ${h} à ${w} × ${LIGNES_ACCUEIL} pour tenir dans la grille d’accueil.`);
  }
  return { ...element, h: LIGNES_ACCUEIL };
}

function plusProche(plan, element) {
  let place = null, distance = Infinity;
  for (let lig = 0; lig + element.h <= LIGNES_ACCUEIL; lig++) {
    for (let col = 0; col + element.w <= COLONNES_ACCUEIL; col++) {
      const d = Math.abs(lig - element.lig) + Math.abs(col - element.col);
      if (d >= distance || !plan.libre(col, lig, element.w, element.h)) continue;
      distance = d;
      place = { col, lig };
    }
  }
  return place;
}

export function rangerAccueil(elements) {
  const plan = creerPlan(COLONNES_ACCUEIL, LIGNES_ACCUEIL);
  const poser = ({ col, lig, w, h }) => plan.poser(col, lig, w, h);
  const places = [...elements], hors = [], debordes = [];
  for (const [index, element] of elements.entries()) {
    if (element.lig + element.h <= LIGNES_ACCUEIL) poser(element);
    else hors.push({ index, element });
  }
  hors.sort((a, b) => a.element.lig - b.element.lig || a.element.col - b.element.col);
  for (const { index, element } of hors) {
    const place = plusProche(plan, element);
    places[index] = place ? { ...element, ...place } : null;
    if (place) poser(places[index]);
    else debordes.push(element);
  }
  return { plan, gardes: places.filter(Boolean), debordes };
}
