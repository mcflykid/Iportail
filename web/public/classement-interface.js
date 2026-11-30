// Calculs sans DOM pour le sélecteur du classement annuel.
import { jourCivil } from './region.js';

export function moisAnneePortail(instant = new Date()) {
  const [annee, mois] = jourCivil(instant).split('-').map(Number);
  return { mois, annee };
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
