// Métadonnées internes partagées entre le pilote, l'agrégation et les relevés.
export const GARDE_ETAT = Symbol('fenêtre de commande');
export const creerGardeEtat = () => ({ enCours: 0, termineLe: -Infinity });

export async function pendantCommande(gardes, transmettre, horloge = Date.now) {
  for (const garde of gardes) garde.enCours++;
  try {
    return await transmettre();
  } finally {
    const date = horloge();
    for (const garde of gardes) {
      garde.enCours--;
      garde.termineLe = date;
    }
  }
}

export function observationValide(observation, maintenant) {
  const garde = observation[GARDE_ETAT];
  return !(observation.expireLe <= maintenant) && (!garde ||
    (garde.enCours === 0 && observation.observeLe > garde.termineLe &&
      (observation.sourceEtat !== 'cloud' || maintenant >= garde.termineLe + 8000)));
}
