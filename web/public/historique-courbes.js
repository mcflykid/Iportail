// Seuls les points sont gardés en mémoire dans la page, par source et par série.
const HEURE = 3_600_000;
const PLAFOND = 400;
const historiques = new Map();

export function viderHistoriques() {
  for (const { series } of historiques.values()) series.clear();
  historiques.clear();
}

export function creerHistorique(source, duree = HEURE, pasFusion) {
  const memoire = historiques.get(source) ?? { series: new Map(), duree, pasFusion };
  const { series } = memoire;
  const dansFenetre = (p, maintenant) => maintenant - p.date <= memoire.duree && p.date <= maintenant + 60_000;
  if (source !== undefined) historiques.set(source, memoire);
  const garder = (cle, points, fusion = false) => {
    // Une lecture lancée avant la fermeture de session ne peut pas repeupler sa mémoire.
    if (source !== undefined && historiques.get(source) !== memoire) return;
    const maintenant = Date.now();
    const valides = points.filter((p) => Number.isFinite(p.date) && dansFenetre(p, maintenant));
    // L’heure du relevé rapproche le direct de son archive sans changer le créneau de celle-ci.
    const archives = new Map(valides.filter((p) => Number.isFinite(p.dateReleve)).map((p) => [p.dateReleve, p]));
    const uniques = new Map();
    for (const p of valides) {
      const archive = p.dateReleve === undefined ? archives.get(p.date) : undefined;
      const point = archive ? { ...archive, valeur: p.valeur } : p;
      uniques.set(point.date, point);
    }
    const tries = [...uniques.values()].sort((a, b) => a.date - b.date);
    // Garder le dernier relevé de chaque créneau lors de la fusion ou avant d’atteindre le plafond.
    const pas = memoire.pasFusion;
    const retenus = pas && (fusion || tries.length > PLAFOND)
      ? [...new Map(tries.map((p) => [Math.floor(p.date / pas), p])).values()]
      : tries;
    series.set(cle, retenus.slice(-PLAFOND));
  };
  const lire = (cle) => {
    const maintenant = Date.now();
    const points = (series.get(cle) ?? []).filter((p) => dansFenetre(p, maintenant)).slice(-PLAFOND);
    if (points.length) series.set(cle, points);
    else series.delete(cle);
    return points;
  };
  return {
    ajouter(cle, valeur, date = Date.now()) {
      if (Number.isFinite(valeur) && Number.isFinite(date)) {
        garder(cle, [...lire(cle), { date, valeur }]);
      }
    },
    // La supervision comble les trous. À date égale, le relevé déjà affiché l’emporte.
    amorcer(cle, points) {
      const archives = points.filter((p) => Number.isFinite(p.valeur));
      garder(cle, [...archives, ...lire(cle)], archives.length > 0);
    },
    remplacer: garder,
    lire,
    derniers() {
      return Object.fromEntries([...series.keys()].flatMap((cle) => {
        const point = lire(cle).at(-1);
        return point ? [[cle, point.valeur]] : [];
      }));
    },
  };
}

export function creerHistoriqueMachine(source, duree, pasFusion) {
  const reel = creerHistorique(source, duree, pasFusion);
  const demonstration = creerHistorique(source + '-demo');
  const memoire = historiques.get(source);
  const courant = () => memoire.demo ? demonstration : reel;
  return {
    reel, courant,
    estDemo: () => memoire.demo === true,
    relever(donnees, mesures, cles) {
      memoire.demo = donnees.demo === true;
      const historique = courant();
      if (Number.isFinite(donnees.dateReleve)) {
        for (const cle of cles) historique.ajouter(cle, mesures[cle], donnees.dateReleve);
      }
      return historique;
    },
  };
}
