import { etatDissociation } from '../stockage/dissociation-atelier3d.js';
import { cheminsDonnees } from '../chemins-donnees.js';
import { lireSourcePrivee, reprendreFichierDansCoffre } from '../stockage/reprise-coffre.js';

export const CLE_COMPTE_ATELIER3D = 'ATELIER3D_COMPTE_ANYCUBIC';
const LIMITE_COMPTE = 16 * 1024;
const LIMITE_ENCODEE = Math.ceil(LIMITE_COMPTE / 3) * 4;

function valide(contenu) {
  try {
    const compte = JSON.parse(contenu.toString('utf8'));
    return compte && typeof compte === 'object' && !Array.isArray(compte) && Object.keys(compte).length === 2 &&
      typeof compte.email === 'string' && [...compte.email].length <= 320 && /^[^\s@]+@[^\s@]+$/.test(compte.email) &&
      typeof compte.password === 'string' && compte.password.length > 0 && [...compte.password].length <= 512 &&
      !compte.password.includes('\0');
  } catch { return false; }
}

export const COMPTE_ATELIER3D_COFFRE = Object.freeze({
  limite: LIMITE_ENCODEE,
  valider(valeur) {
    if (typeof valeur !== 'string' || valeur.length > LIMITE_ENCODEE) return false;
    const contenu = Buffer.from(valeur, 'base64');
    try {
      return contenu.length <= LIMITE_COMPTE && contenu.toString('base64') === valeur && valide(contenu);
    } finally { contenu.fill(0); }
  },
});

export function migrerCompteAtelier3d(dossier, ouvrirCoffre) {
  if (etatDissociation(dossier) !== undefined) return false;
  const { atelierCompte: fichier, coffre: fichierCoffre } = cheminsDonnees(dossier);
  return reprendreFichierDansCoffre({ dossier, fichier, fichierCoffre, ouvrirCoffre,
    nom: CLE_COMPTE_ATELIER3D, limite: LIMITE_COMPTE, valider: valide });
}

export function lireCompteAtelier3dHistorique(dossier, fichier) {
  let contenu;
  try {
    contenu = lireSourcePrivee(dossier, fichier, LIMITE_COMPTE);
    if (!contenu) return undefined;
    return valide(contenu) ? contenu.toString('base64') : '';
  } catch { return ''; }
  finally { contenu?.fill(0); }
}
