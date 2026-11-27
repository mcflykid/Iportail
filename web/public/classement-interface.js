// Calculs sans DOM pour le sélecteur du classement annuel.
const PARIS = new Intl.DateTimeFormat('en-GB', {
  month: 'numeric', year: 'numeric', timeZone: 'Europe/Paris',
});

export function dateParisMoisAnnee(instant = new Date()) {
  const parties = Object.fromEntries(PARIS.formatToParts(instant)
    .filter((partie) => partie.type !== 'literal')
    .map(({ type, value }) => [type, Number(value)]));
  return { mois: parties.month, annee: parties.year };
}

// Si la sélection suivait le mois courant, elle suit le nouveau mois. Si elle
// appartenait à une année révolue, elle repart en janvier de l'année actuelle.
export function actualiserSelectionAnnuelle({
  moisChoisi, anneeSelection, moisPrecedent, anneePrecedente, moisCourant, anneeCourante,
}) {
  if (anneeSelection < anneeCourante) return { moisChoisi: 1, anneeSelection: anneeCourante };
  if (anneeSelection > anneeCourante) return { moisChoisi: moisCourant, anneeSelection: anneeCourante };
  if (moisChoisi === moisPrecedent && anneePrecedente === anneeCourante) {
    return { moisChoisi: moisCourant, anneeSelection: anneeCourante };
  }
  return { moisChoisi: Math.min(moisCourant, Math.max(1, moisChoisi)), anneeSelection: anneeCourante };
}
