export const NOMS_AXES = { deplacer: 'Déplacement', origine: 'Retour à l’origine', 'liberer-moteurs': 'Libération des moteurs' };
export function motifAxe(etat, action, choix) {
  if (!etat?.commandes_actives) return 'Commandes désactivées.';
  const statut = etat.machine?.statut;
  if (etat.etat !== 'disponible' || statut?.fraicheur !== 'fraiche' || statut.valeur !== 'au_repos') {
    return 'Un relevé récent de la machine au repos est nécessaire.';
  }
  const cap = etat.appareil;
  if (cap?.resultat === 'attente' || cap?.resultat === 'incertain') return 'En attente du résultat de la machine.';
  if (!cap?.axes) return 'Commande indisponible pour ce modèle, ce micrologiciel ou cette connexion.';
  if (action !== 'deplacer') return '';
  if (!cap.references?.includes(choix.axe)) return 'Origine de cet axe à confirmer.';
  const pos = cap.position?.[choix.axe];
  if (!Number.isFinite(pos)) return 'Position récente de cet axe inconnue.';
  const fin = pos + choix.sens * choix.pas;
  return fin < 0 || fin > 250 ? 'Course disponible insuffisante.' : '';
}
