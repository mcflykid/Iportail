const nombres = new Intl.NumberFormat('fr-FR', { maximumFractionDigits: 2 });
export const formatWh = (n) => nombres.format(n) + ' Wh';
export function formatDuree(n) {
  const minutes = Math.round(n);
  return minutes < 60 ? `${minutes} min` : `${Math.floor(minutes / 60)} h ${String(minutes % 60).padStart(2, '0')}`;
}

export const PERIODES_ENERGIE = [['jour', 'Jour', 1], ['semaine', 'Semaine', 7], ['mois', 'Mois', 30]];
const jourDecale = (date, decalage) => new Date(Date.parse(date + 'T00:00:00Z') + decalage * 86_400_000).toISOString().slice(0, 10);
export function joursEnergie(donnees, periode, appareils) {
  if (!donnees?.aujourdhui) return [];
  const nombre = PERIODES_ENERGIE.find(([p]) => p === periode)?.[2] ?? 1;
  const jours = Array.from({ length: nombre }, (_, i) => ({
    date: jourDecale(donnees.aujourdhui, i - nombre + 1), minutes: null, wh: null, estimee: false,
  }));
  const parDate = new Map(jours.map((j) => [j.date, j]));
  for (const appareil of appareils) for (const mesure of appareil.jours) {
    const jour = parDate.get(mesure.date);
    if (!jour) continue;
    for (const cle of ['minutes', 'wh']) if (Number.isFinite(mesure[cle])) jour[cle] = (jour[cle] ?? 0) + mesure[cle];
    jour.estimee ||= mesure.estimee === true;
  }
  return jours;
}
export function bilanEnergie(jours) {
  const total = (cle) => jours.some((j) => Number.isFinite(j[cle])) ? jours.reduce((s, j) => s + (j[cle] ?? 0), 0) : null;
  return { minutes: total('minutes'), wh: total('wh'), estimee: jours.some((j) => j.estimee) };
}

export const ATELIER_MAISON = '/admin/app/atelier.html';
export const DEMO_ENERGIE = {
  demo: true, aujourdhui: '2026-11-24', tarifKwh: null,
  lampes: [{ id: 'exemple', nom: 'Lampe de la chambre', jours: [
    { date: '2026-11-22', wh: 18, minutes: 90, estimee: true },
    { date: '2026-11-23', wh: 24.5, minutes: 120, estimee: true },
    { date: '2026-11-24', wh: 6.75, minutes: 45, estimee: true },
  ] }],
  maison: { watts: 120, jours: [{ date: '2026-11-24', wh: 845 }] },
};
