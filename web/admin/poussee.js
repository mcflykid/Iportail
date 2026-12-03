// Le calcul conserve les références d’origine. Seul l’éditeur applique les coordonnées après le dépôt.
const memeElement = (a, b) => a.type === b.type && a.id === b.id;
const ordre = (a, b) => a.lig - b.lig || a.col - b.col;
const collide = (a, b) => a.col < b.col + b.element.w && b.col < a.col + a.element.w &&
  a.lig < b.lig + b.element.h && b.lig < a.lig + a.element.h;
const placement = (element, { col, lig } = element) => ({ element, col, lig });

export function placementsValides(places, cols, lignes) {
  return places.length <= 120 && places.every((x, i) =>
    [x.col, x.lig, x.element.w, x.element.h].every(Number.isInteger) &&
    x.col >= 0 && x.lig >= 0 && x.element.w > 0 && x.element.h > 0 &&
    x.col + x.element.w <= cols && x.lig + x.element.h <= lignes &&
    !places.slice(0, i).some((autre) => collide(x, autre)));
}

export function calculerPoussee(pages, element, {
  origine = null, destination, col, lig, cols, lignes, estPrive = () => false,
}) {
  const page = pages[destination], depot = placement(element, { col, lig });
  if (!page || (estPrive(element) && !page.prive) || !placementsValides([depot], cols, lignes)) return null;
  if (pages.some((p, i) => p.elements.some((e) => memeElement(e, element) && (i !== origine || e !== element)))) return null;

  const index = (p) => p.lig * cols + p.col;
  const fin = cols * lignes - 1;
  function libre(places, e, debut, sens) {
    if (places.length >= 120) return null;
    for (let i = debut; i >= 0 && i <= fin; i += sens) {
      const c = i % cols, l = Math.floor(i / cols);
      if (c + e.w > cols || l + e.h > lignes) continue;
      const candidat = placement(e, { col: c, lig: l });
      if (!places.some((autre) => collide(candidat, autre))) return candidat;
    }
    return null;
  }

  function essayer(sens, deborder) {
    const resultat = pages.map((p) => p.elements.filter((e) => e !== element).map((e) => placement(e)));
    const places = resultat[destination];
    const aPlacer = places.splice(0).sort((a, b) => sens * ordre(a, b));
    places.push(depot);
    let curseur = index(depot) + sens, pousser = false, suite = destination;
    let curseurSuite = 0;
    for (const ancien of aPlacer) {
      const e = ancien.element, avant = index(ancien);
      if (suite === destination && (!pousser || (avant - curseur) * sens >= 0) &&
          places.length < 120 && !places.some((autre) => collide(ancien, autre))) {
        places.push(ancien);
        if (pousser) curseur = avant + sens;
        continue;
      }
      pousser = true;
      const debut = sens > 0 ? Math.max(avant, curseur) : Math.min(avant, curseur);
      const trouve = suite === destination && libre(places, e, debut, sens);
      if (trouve) {
        places.push(trouve);
        curseur = index(trouve) + sens;
        continue;
      }
      if (!deborder) return null;
      if (suite === destination) suite++;
      // On traverse uniquement les pages de même visibilité, sans déplacer leur contenu existant.
      for (; suite < pages.length; suite++, curseurSuite = 0) {
        if (Boolean(pages[suite].prive) !== Boolean(page.prive) || (estPrive(e) && !pages[suite].prive)) continue;
        const autre = libre(resultat[suite], e, curseurSuite, 1);
        if (!autre) continue;
        resultat[suite].push(autre);
        curseurSuite = index(autre) + 1;
        break;
      }
      if (suite === pages.length) return null;
    }
    return resultat.map((p) => p.sort(ordre));
  }

  // Quand le bord bloque le flux, la case libérée par le glisser peut permettre un décalage en sens inverse.
  return essayer(1, false) ?? essayer(-1, false) ?? essayer(1, true);
}
