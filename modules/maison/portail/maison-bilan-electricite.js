const JOUR = 86_400_000;
const dateIso = (ms) => new Date(ms).toISOString().slice(0, 10);
const minuit = (date) => Date.parse(date + 'T00:00:00Z');
const decaler = (date, jours) => dateIso(minuit(date) + jours * JOUR);
const total = (valeurs) => valeurs.reduce((somme, wh) => somme + wh, 0);

function releves(jours) {
  return new Map((jours ?? []).filter(({ date, wh }) => /^\d{4}-\d\d-\d\d$/.test(date) &&
    Number.isFinite(wh) && wh >= 0).map(({ date, wh }) => [date, wh]));
}

export function bilanCompteur(jours, date) {
  const valeurs = releves(jours);
  const courant = date.slice(0, 7);
  const precedent = decaler(courant + '-01', -1).slice(0, 7);
  const duMois = [...valeurs].filter(([jour]) => jour.startsWith(courant) && jour <= date);
  const communs = duMois.flatMap(([jour, wh]) => {
    const avant = valeurs.get(precedent + jour.slice(7));
    return avant === undefined ? [] : [[wh, avant]];
  });
  const base = total(communs.map(([, avant]) => avant));
  const ecart = communs.length ? total(communs.map(([wh]) => wh)) - base : null;
  return { aujourdhui: valeurs.get(date) ?? null, hier: valeurs.get(decaler(date, -1)) ?? null,
    avantHier: valeurs.get(decaler(date, -2)) ?? null,
    mois: { wh: duMois.length ? total(duMois.map(([, wh]) => wh)) : null, nombre: duMois.length,
      comparable: communs.length, ecart, variation: base > 0 ? ecart / base : null } };
}

export function periodeCompteur(jours, date, periode) {
  const valeurs = releves(jours);
  const fin = valeurs.has(date) ? date : decaler(date, -1);
  if (periode === 'annuel') {
    const [annee, mois] = date.split('-').map(Number);
    return Array.from({ length: 12 }, (_, i) => {
      const prefixe = dateIso(Date.UTC(annee, mois - 12 + i, 1)).slice(0, 7);
      const mesures = [...valeurs].filter(([j]) => j.startsWith(prefixe) && j <= date).map(([, wh]) => wh);
      return { date: prefixe, wh: mesures.length ? total(mesures) : null, nombre: mesures.length };
    });
  }
  const nombre = { jour: 1, semaine: 7, mois: 30 }[periode];
  return Array.from({ length: nombre }, (_, i) => {
    const jour = decaler(fin, i + 1 - nombre);
    return { date: jour, wh: valeurs.get(jour) ?? null, nombre: Number(valeurs.has(jour)) };
  });
}

// Écart avec la période précédente, sur les seuls jours relevés des deux côtés.
export function ecartPeriode(jours, serie, periode) {
  if (periode === 'annuel') return null;
  const debut = serie[0].date;
  // Les relevés antérieurs seuls : la période précédente finit toujours la veille, même si ce jour-là manque.
  const avant = periodeCompteur((jours ?? []).filter((j) => j.date < debut), debut, periode);
  let courant = 0, precedent = 0;
  for (const [i, { wh }] of serie.entries()) {
    if (wh === null || avant[i].wh === null) continue;
    courant += wh;
    precedent += avant[i].wh;
  }
  return precedent > 0 ? courant / precedent - 1 : null;
}
