// Ferme d'abord le dialogue modal de Réglages, puis ouvre le journal principal.
export async function ouvrirHistoriqueDepuisReglages(fermerReglages, ouvrirCentre) {
  await fermerReglages();
  ouvrirCentre();
}
