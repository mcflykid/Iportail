const identiques = (a, b) => JSON.stringify(a) === JSON.stringify(b);
const objet = valeur => valeur !== null && typeof valeur === 'object' && !Array.isArray(valeur);

// Les listes, dont l'ordre des pages, restent indivisibles. Un conflit laisse les deux modèles disponibles.
export function fusionnerBrouillon(base, courant, brouillon, priorite) {
  let conflit = false;
  function fusionner(avant, actuel, repris) {
    if (identiques(actuel, avant) || identiques(actuel, repris)) return repris;
    if (identiques(repris, avant)) return actuel;
    if ([avant, actuel, repris].every(objet)) {
      const cles = new Set([...Object.keys(avant), ...Object.keys(actuel), ...Object.keys(repris)]);
      return Object.fromEntries([...cles].map(cle => [cle, fusionner(avant[cle], actuel[cle], repris[cle])])
        .filter(([, valeur]) => valeur !== undefined));
    }
    if (priorite === 'courant') return actuel;
    if (priorite === 'brouillon') return repris;
    conflit = true;
    return repris;
  }
  const modele = fusionner(base, courant, brouillon);
  return conflit ? null : structuredClone(modele);
}
