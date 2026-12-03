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

export function comparaisonAnnuelle(jours) {
  const releves = new Map();
  for (const jour of Array.isArray(jours) ? jours.filter(dateValide) : []) {
    releves.set(jour.date, (releves.get(jour.date) ?? 0) + jour.wh);
  }
  if (!releves.size) return null;
  const annee = Math.max(...Array.from(releves.keys(), (date) => Number(date.slice(0, 4))));
  const total = (valeurs) => valeurs.reduce((somme, wh) => somme + wh, 0);
  const mois = Array.from({ length: 12 }, (_, i) => {
    const numero = i + 1;
    const suffixe = '-' + String(numero).padStart(2, '0') + '-';
    const courant = [], precedent = [], commun = [];
    for (let jour = 1; jour <= 31; jour++) {
      const fin = suffixe + String(jour).padStart(2, '0');
      const a = releves.get(annee + fin);
      const b = releves.get(annee - 1 + fin);
      if (a !== undefined) courant.push(a);
      if (b !== undefined) precedent.push(b);
      if (a !== undefined && b !== undefined) commun.push([a, b]);
    }
    // Une différence entre mois partiels ne doit jamais mélanger des jours différents.
    const joursCommuns = commun.length;
    if (joursCommuns) {
      const a = total(commun.map(([wh]) => wh));
      const b = total(commun.map(([, wh]) => wh));
      return { numero, courant: a, precedent: b, ecart: a - b, joursCommuns };
    }
    return { numero, courant: courant.length ? total(courant) : null,
      precedent: precedent.length ? total(precedent) : null, ecart: null, joursCommuns };
  });
  return { annee, mois };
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

export function bilansTempo(annees) {
  const total = (points) => points.reduce((somme, point) => somme + point.wh, 0);
  // Comparer les mêmes dates du calendrier, y compris après un 29 février.
  const datePoint = (annee, jour) => new Date(Date.UTC(Number(annee.slice(0, 4)), 8, 1 + jour)).toISOString().slice(0, 10);
  const saisons = new Map(annees.map(({ annee, points }) => [annee,
    new Map(points.map(({ jour, wh }) => [datePoint(annee, jour).slice(5), wh]))]));
  return annees.map(({ annee, points }) => {
    const debut = Number(annee.slice(0, 4));
    const precedent = saisons.get(`${debut - 1}-${debut}`);
    const communs = [...saisons.get(annee)].filter(([jour]) => precedent?.has(jour));
    const avant = communs.reduce((somme, [jour]) => somme + precedent.get(jour), 0);
    const actuel = communs.reduce((somme, [, wh]) => somme + wh, 0);
    return { annee, wh: total(points), debut: datePoint(annee, points[0].jour), fin: datePoint(annee, points.at(-1).jour),
      joursCommuns: communs.length, variation: avant > 0 ? (actuel - avant) / avant : null };
  });
}
