// Explication d’un direct sans image d’après les étapes relevées côté imprimante (#892).
// Les étapes sont des identifiants fixes venus du serveur ; la réponse est une clé de texte de la visionneuse, ou null
// quand les étapes ne disent rien de plus que le constat générique.
export function expliquerEtapes(etapes) {
  const etat = Object.fromEntries((Array.isArray(etapes) ? etapes : []).map(e => [e?.id, e?.etat]));
  if (etat.initialisation_echouee === 'echec' || etat.capture_echouee === 'echec') return 'imprimante_en_echec';
  if (etat.session === 'ok' && etat.acquittee === 'attente') return 'imprimante_muette';
  if (etat.envoi_demarre === 'ok') return 'flux_bloque';
  return null;
}
