// Exemples pour le widget quand le moteur natif n’a encore aucun abonnement.
export const DEMO_ACTUALITES = { demo: true, sections: [
  { id: 'non-lus', titre: 'Non lus', elements: [
    { titre: 'Pourquoi les oiseaux choisissent certaines villes', source: 'Le carnet nature', quand: '2026-11-24T08:20:00.000Z', lien: null },
    { titre: 'Une carte de la nuit étoilée pour cet hiver', source: 'Observatoire de poche', quand: '2026-11-24T07:30:00.000Z', lien: null },
    { titre: 'Construire un petit jardin sur un balcon', source: 'Atelier du quotidien', quand: '2026-11-23T15:40:00.000Z', lien: null },
  ] },
  { id: 'favoris', titre: 'Favoris', elements: [
    { titre: 'Les métiers derrière une restauration de film', source: 'La revue des images', quand: '2026-11-22T10:00:00.000Z', lien: null },
  ] },
] };

export function creerActualites() {
  return () => structuredClone(DEMO_ACTUALITES);
}
