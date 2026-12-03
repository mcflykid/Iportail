const publics = new Map();
let prives;

export function renouvelerContextesPrives(connecte) {
  prives?.clear();
  prives = connecte ? new Map() : undefined;
}

// Les modules déclarent les seuls choix mémorisables et les choix encore disponibles.
// La mémoire vit dans la page et la partie privée appartient à la session courante.
export function contexteApp({ id, prive = false, mode, choix, accueil, autorise = () => true }) {
  const memoire = prive ? prives : publics;
  const accessible = () => memoire && (!prive || memoire === prives) && autorise();
  return {
    ouvrir(destination) {
      if (destination !== undefined) return choix.includes(destination) ? destination : accueil;
      if (!accessible()) return accueil;
      const retenu = memoire.get(id);
      if (retenu?.mode === mode && choix.includes(retenu?.valeur)) return retenu.valeur;
      memoire.delete(id);
      return accueil;
    },
    retenir(valeur) {
      if (accessible() && choix.includes(valeur)) memoire.set(id, { mode, valeur });
    },
  };
}
