export const CORBEILLE = '.corbeille';
export const MAX_NOM = 200;
const erreur = (statut, message) => Object.assign(new Error(message), { statut });
// Un nom d'élément : ni séparateur, ni caractère de contrôle, ni « . » / « .. », 200 caractères au plus.
export function nomValide(nom) {
  if (typeof nom !== 'string') return false;
  const bas = nom.normalize('NFC').toLowerCase();      // « .CORBEILLE », « .Envoi-… » : même chose sur un système de fichiers insensible à la casse
  return nom.length > 0 && nom.length <= MAX_NOM && nom !== '.' && nom !== '..' &&
    !/[\\/\u0000-\u001f\u007f]/.test(nom) && nom.trim() === nom && bas !== CORBEILLE && !bas.startsWith('.envoi-');
}

// Chemin relatif « a/b/c » → segments vérifiés. Racine = []. Refuse « .. », absolus, doubles barres, .corbeille.
export function segments(rel) {
  if (rel === undefined || rel === null || rel === '') return [];
  if (typeof rel !== 'string' || rel.length > 1024 || rel.startsWith('/') || rel.endsWith('/')) throw erreur(400, 'Chemin invalide.');
  const liste = rel.split('/');
  if (!liste.every(nomValide)) throw erreur(400, 'Chemin invalide.');
  return liste;
}

export const joinRel = (dossier, nom) => (dossier ? dossier + '/' : '') + nom;
export const parentRel = (rel) => rel.split('/').slice(0, -1).join('/');
