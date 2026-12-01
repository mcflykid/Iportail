import { cheminsDonnees } from '../chemins-donnees.js';
import { lireSourcePrivee, reprendreFichierDansCoffre } from '../stockage/reprise-coffre.js';

export const CLE_COMPTE_ADMIN = 'COMPTE_ADMINISTRATEUR';
export const LIMITE_COMPTE = 16 * 1024;
export const UTILISATEUR = /^[a-z0-9][a-z0-9._-]{2,39}$/;
const HEX_32 = /^[a-f0-9]{32}$/;
const HEX_64 = /^[a-f0-9]{64}$/;
const SECRET_TOTP = /^[A-Z2-7]{32}$/;

function analyser(contenu) {
  let compte;
  try { compte = JSON.parse(contenu.toString('utf8')); } catch { return; }
  if (compte?.algo !== 'scrypt' || ![16384, 32768].includes(compte.N) ||
      compte.r !== 8 || compte.p !== 1 || ![32, 64].includes(compte.longueur) ||
      typeof compte.sel !== 'string' || !HEX_32.test(compte.sel) ||
      typeof compte.hash !== 'string' || compte.hash.length !== compte.longueur * 2 || !/^[a-f0-9]+$/.test(compte.hash) ||
      (compte.utilisateur !== undefined && (typeof compte.utilisateur !== 'string' || !UTILISATEUR.test(compte.utilisateur)))) return;
  const { totp } = compte;
  if (totp !== undefined && (!totp || typeof totp.secret !== 'string' || !SECRET_TOTP.test(totp.secret) ||
      typeof totp.actif !== 'boolean' || !Number.isSafeInteger(totp.dernierPas) || totp.dernierPas < -1 ||
      !Array.isArray(totp.secours) || totp.secours.length > 8 ||
      !totp.secours.every(h => typeof h === 'string' && HEX_64.test(h)))) return;
  return compte;
}

export function lireCompteEncode(valeur) {
  if (typeof valeur !== 'string' || valeur.length > Math.ceil(LIMITE_COMPTE / 3) * 4) return;
  const contenu = Buffer.from(valeur, 'base64');
  try {
    if (contenu.length <= LIMITE_COMPTE && contenu.toString('base64') === valeur) return analyser(contenu);
  } finally { contenu.fill(0); }
}

export function lireCompteAdmin(dossier, coffre) {
  const contenu = lireSourcePrivee(dossier, cheminsDonnees(dossier).auth, LIMITE_COMPTE);
  if (contenu) {
    try {
      const compte = analyser(contenu);
      if (compte) return compte;
    } finally { contenu.fill(0); }
    throw new Error('Compte d’origine illisible.');
  }
  const valeur = coffre?.lire(CLE_COMPTE_ADMIN);
  if (valeur === undefined) return null;
  const compte = lireCompteEncode(valeur);
  if (!compte) throw new Error('Compte du coffre illisible.');
  return compte;
}

export function migrerCompteAdmin(dossier, ouvrirCoffre) {
  const { auth: fichier, coffre: fichierCoffre } = cheminsDonnees(dossier);
  return reprendreFichierDansCoffre({ dossier, fichier, fichierCoffre, ouvrirCoffre,
    nom: CLE_COMPTE_ADMIN, limite: LIMITE_COMPTE, valider: contenu => Boolean(analyser(contenu)) });
}
