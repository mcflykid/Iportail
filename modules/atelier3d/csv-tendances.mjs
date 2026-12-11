const cellule = valeur => {
  const texte = String(valeur);
  return '"' + (typeof valeur === 'string' && /^\s*[=+@-]/.test(texte) ? "'" + texte : texte).replaceAll('"', '""') + '"';
};

const jourValide = jour => {
  if (typeof jour !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(jour)) return false;
  const date = new Date(jour + 'T00:00:00Z');
  return Number.isFinite(date.getTime()) && date.toISOString().slice(0, 10) === jour;
};

function temperaturesValides(temperatures) {
  return temperatures == null || (Array.isArray(temperatures) && temperatures.length === 2 &&
    temperatures.every((plage, i) => plage === null || (Array.isArray(plage) && plage.length === 2 &&
      plage.every(v => Number.isFinite(v) && v >= -40 && v <= (i === 0 ? 500 : 200)) && plage[0] <= plage[1])));
}

export function csvTendances(donnees) {
  if (!donnees || donnees.etat !== 'disponible' || typeof donnees.historique_complet !== 'boolean' ||
      !Array.isArray(donnees.jours) || donnees.jours.length > 30 || donnees.jours.some(jour =>
        !jour || !jourValide(jour.jour) || !temperaturesValides(jour.temperatures) || !(jour.impressions === null || Number.isSafeInteger(jour.impressions) && jour.impressions >= 0) ||
        !(jour.minutes === null || Number.isFinite(jour.minutes) && jour.minutes >= 0) ||
        !Number.isSafeInteger(jour.durees_connues) || jour.durees_connues < 0 ||
        Number.isSafeInteger(jour.impressions) && jour.durees_connues > jour.impressions)) return null;
  const couverture = donnees.historique_complet ? 'Historique complet' : 'Historique partiel';
  const archives = donnees.archive_disponible ? 'Disponibles' : 'Indisponibles';
  const lignes = [
    ['Jour UTC', 'Impressions terminées ou arrêtées', 'Durée connue (minutes)', 'Durées renseignées',
      'Buse min (°C)', 'Buse max (°C)', 'Plateau min (°C)', 'Plateau max (°C)', 'Couverture', 'Archives de température'],
    ...donnees.jours.map(jour => {
      const [buse, plateau] = donnees.archive_disponible && jour.temperatures || [];
      return [jour.jour, jour.impressions ?? '', jour.minutes ?? '', jour.durees_connues,
        ...(buse ?? ['', '']), ...(plateau ?? ['', '']), couverture, archives];
    }),
  ];
  return '\uFEFF' + lignes.map(ligne => ligne.map(cellule).join(',')).join('\r\n') + '\r\n';
}
