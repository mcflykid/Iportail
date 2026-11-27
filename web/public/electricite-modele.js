const dateValide = (jour) => typeof jour?.date === 'string' && /^\d{4}-\d\d-\d\d$/.test(jour.date)
  && Number.isFinite(jour.wh) && jour.wh >= 0;

export const anneeTempo = (date) => {
  const [annee, mois] = date.split('-').map(Number);
  const debut = mois >= 9 ? annee : annee - 1;
  return `${debut}-${debut + 1}`;
};

export function moisElectricite(donnees) {
  const repartition = donnees?.repartition ?? {};
  const couts = new Map((donnees?.cout?.historique ?? []).map((cout) => [cout.mois, cout]));
  const groupes = new Map();
  for (const jour of Array.isArray(donnees?.jours) ? donnees.jours.filter(dateValide) : []) {
    const nom = jour.date.slice(0, 7);
    const bilan = groupes.get(nom) ?? { mois: nom, wh: 0, hcWh: 0, hpWh: 0, joursCreuxConnus: 0 };
    bilan.wh += jour.wh;
    const heures = repartition[jour.date];
    if (Number.isFinite(heures?.hcWh) && Number.isFinite(heures?.hpWh)) {
      bilan.hcWh += heures.hcWh;
      bilan.hpWh += heures.hpWh;
      bilan.joursCreuxConnus++;
    }
    groupes.set(nom, bilan);
  }
  return [...groupes.values()].sort((a, b) => a.mois.localeCompare(b.mois)).map((mois) => {
    const cout = couts.get(mois.mois);
    const heuresConnues = mois.joursCreuxConnus > 0;
    const [annee, numeroMois] = mois.mois.split('-').map(Number);
    const nombreDeJours = new Date(Date.UTC(annee, numeroMois, 0)).getDate();
    return { ...mois, hcWh: heuresConnues ? mois.hcWh : null, hpWh: heuresConnues ? mois.hpWh : null,
      ...(cout ? { energieTtc: cout.energieTtc, abonnementTtc: cout.abonnementTtc, totalTtc: cout.totalTtc,
        taxes: cout.taxes, coutEstime: cout.estimee || cout.taxes?.estimee === true } : {}),
      repartitionPartielle: heuresConnues && mois.joursCreuxConnus < nombreDeJours };
  });
}

export function comparaisonMois(donnees, aujourdhui) {
  const mois = moisElectricite(donnees);
  const [annee, numeroMois] = aujourdhui.slice(0, 7).split('-').map(Number);
  const nom = (a) => `${a}-${String(numeroMois).padStart(2, '0')}`;
  const courant = mois.find((m) => m.mois === nom(annee)) ?? null;
  const precedent = mois.find((m) => m.mois === nom(annee - 1)) ?? null;
  return { courant, precedent,
    coutCourantTtc: courant?.totalTtc ?? null,
    ecartWh: courant && precedent ? courant.wh - precedent.wh : null,
    ecartPourcent: courant && precedent?.wh > 0 ? Math.round((courant.wh - precedent.wh) * 100 / precedent.wh) : null,
  };
}

export function courbesTempo(jours) {
  const groupes = new Map();
  for (const jour of Array.isArray(jours) ? jours.filter(dateValide) : []) {
    const saison = anneeTempo(jour.date);
    const [debut] = saison.split('-').map(Number);
    const index = Math.floor((Date.parse(jour.date + 'T12:00:00Z') - Date.UTC(debut, 8, 1, 12)) / 86_400_000);
    const points = groupes.get(saison) ?? [];
    const present = points.find((point) => point.jour === index);
    if (present) present.wh += jour.wh;
    else points.push({ jour: index, wh: jour.wh });
    groupes.set(saison, points);
  }
  return [...groupes].sort(([a], [b]) => a.localeCompare(b)).map(([annee, points]) => ({ annee,
    points: points.sort((a, b) => a.jour - b.jour) }));
}
