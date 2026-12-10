// Seuls les points sont gardés en mémoire dans la page, par source et par série.
const HEURE = 3_600_000;
const historiques = new Map();
const borner = (points, maintenant) => points.filter((p) => maintenant - p.date <= HEURE && p.date <= maintenant + 60_000).slice(-400);

export function viderHistoriques() {
  for (const { series } of historiques.values()) series.clear();
  historiques.clear();
}

export function creerHistorique(source) {
  const memoire = historiques.get(source) ?? { series: new Map() };
  const { series } = memoire;
  if (source !== undefined) historiques.set(source, memoire);
  const garder = (cle, points) => {
    // Une lecture lancée avant la fermeture de session ne peut pas repeupler sa mémoire.
    if (source !== undefined && historiques.get(source) !== memoire) return;
    const uniques = new Map(points.filter((p) => Number.isFinite(p.date)).map((p) => [p.date, p]));
    series.set(cle, borner([...uniques.values()].sort((a, b) => a.date - b.date), Date.now()));
  };
  const lire = (cle) => {
    const points = borner(series.get(cle) ?? [], Date.now());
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
      garder(cle, [...points.filter((p) => Number.isFinite(p.valeur)), ...lire(cle)]);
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

export function creerHistoriqueMachine(source) {
  const reel = creerHistorique(source);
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
