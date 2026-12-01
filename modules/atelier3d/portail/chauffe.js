// Décisions de chauffe de l’Atelier 3D, séparées du rendu pour être testées sans navigateur.
// Une seule cible par commande, comme l’ordre de projet du constructeur.

export const ACTION_CHAUFFE = 'chauffer';

export const CIBLES_CHAUFFE = {
  buse: { libelle: 'Buse', champLimite: 'target_nozzle_temp', bouton: 'Préchauffer la buse' },
  plateau: { libelle: 'Plateau', champLimite: 'target_hotbed_temp', bouton: 'Préchauffer le plateau' },
};

/** Mode de consigne accepté par le serveur : repos, ou impression suivie. */
export function modeChauffe(resultat) {
  const statut = resultat?.machine?.statut;
  if (resultat?.commandes_actives !== true || resultat?.etat !== 'disponible' || !resultat?.imprimante ||
      statut?.fraicheur !== 'fraiche') return null;
  if (statut.valeur === 'au_repos') return 'repos';
  if (statut.valeur === 'en_cours' || statut.valeur === 'en_pause') return 'impression';
  return null;
}

/** Paire de bornes annoncée pour la cible, ou null quand elle manque ou est incohérente. */
export function limiteChauffe(resultat, cible) {
  const mode = modeChauffe(resultat);
  if (!mode || !Object.hasOwn(CIBLES_CHAUFFE, cible)) return null;
  const paire = resultat.limites_chauffe?.[mode]?.[CIBLES_CHAUFFE[cible].champLimite];
  return Array.isArray(paire) && paire.length === 2 && paire.every(Number.isSafeInteger) &&
    paire[0] >= 0 && paire[0] <= paire[1] ? paire : null;
}

/** Saisie stricte : chiffres seuls, courte, convertie en entier. */
export function valeurChauffe(texte) {
  const valeur = String(texte ?? '').trim();
  return /^\d{1,3}$/.test(valeur) ? Number(valeur) : null;
}

/** La consigne est possible seulement dans les bornes annoncées, sans valeur inventée. */
export function consignePossible(resultat, cible, valeur) {
  const limite = limiteChauffe(resultat, cible);
  return Boolean(limite) && Number.isSafeInteger(valeur) && valeur >= limite[0] && valeur <= limite[1];
}
