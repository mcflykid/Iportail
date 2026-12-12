const nombres = new Intl.NumberFormat('fr-FR', { maximumFractionDigits: 2 });
export const formatWh = (n) => nombres.format(n) + ' Wh';
export function formatDuree(n) {
  const minutes = Math.round(n);
  return minutes < 60 ? `${minutes} min` : `${Math.floor(minutes / 60)} h ${String(minutes % 60).padStart(2, '0')}`;
}

export const PERIODES_ENERGIE = [['jour', 'Jour', 1], ['semaine', 'Semaine', 7], ['mois', 'Mois', 30]];
const jourDecale = (date, decalage) => new Date(Date.parse(date + 'T00:00:00Z') + decalage * 86_400_000).toISOString().slice(0, 10);
export const SOURCE_ENERGIE_MAISON = '/admin/api/prive/maison/energie';
const whMesures = (releve) => releve.estimee !== true && Number.isFinite(releve.wh) && releve.wh >= 0;

export function mesuresConsommation(donnees, exemple = false) {
  if (donnees?.demo && !exemple) return [];
  function derniereMesure(appareils) {
    let date = '', wh = null;
    for (const appareil of appareils) for (const releve of appareil.jours) {
      if (!whMesures(releve) || releve.date < date) continue;
      wh = (releve.date === date ? wh : 0) + releve.wh;
      date = releve.date;
    }
    return wh === null ? null : { date, wh };
  }
  return [
    ['Prises', derniereMesure((donnees?.lampes ?? []).filter((appareil) => appareil.prise))],
    ['Maison', derniereMesure(donnees?.maison ? [donnees.maison] : [])],
  ].filter(([, mesure]) => mesure !== null);
}

export function joursEnergie(donnees, periode, appareils) {
  if (!donnees?.aujourdhui) return [];
  const nombre = PERIODES_ENERGIE.find(([p]) => p === periode)?.[2] ?? 1;
  const jours = Array.from({ length: nombre }, (_, i) => ({
    date: jourDecale(donnees.aujourdhui, i - nombre + 1), minutes: null, wh: null,
  }));
  const parDate = new Map(jours.map((j) => [j.date, j]));
  for (const appareil of appareils) for (const mesure of appareil.jours) {
    const jour = parDate.get(mesure.date);
    if (!jour) continue;
    if (Number.isFinite(mesure.minutes)) jour.minutes = (jour.minutes ?? 0) + mesure.minutes;
    if (whMesures(mesure)) jour.wh = (jour.wh ?? 0) + mesure.wh;
  }
  return jours;
}
export function bilanEnergie(jours) {
  const total = (cle) => jours.some((j) => Number.isFinite(j[cle])) ? jours.reduce((s, j) => s + (j[cle] ?? 0), 0) : null;
  return { minutes: total('minutes'), wh: total('wh') };
}

export const ATELIER_MAISON = '/admin/app/atelier.html';
export const DEMO_ENERGIE = {
  demo: true, aujourdhui: '2026-11-24', tarifKwh: null,
  lampes: [{ id: 'exemple', nom: 'Lampe de la chambre', jours: [
    { date: '2026-11-22', minutes: 90 },
    { date: '2026-11-23', minutes: 120 },
    { date: '2026-11-24', minutes: 45 },
  ] }, { id: 'prise-exemple', nom: 'Prise du bureau', prise: true, jours: [
    { date: '2026-11-24', wh: 36 },
  ] }],
  maison: { watts: 120, jours: [{ date: '2026-11-24', wh: 845 }] },
};
