import { cheminsDonnees } from '../chemins-donnees.js';
import { reprendreFichierDansCoffre, synchroniserDossier } from '../stockage/reprise-coffre.js';

export const CLE_REGLAGES_FICHIERS = 'FICHIERS_REGLAGES_PRIVES';
export const CLE_PARTAGES_FICHIERS = 'FICHIERS_PARTAGES_PRIVES';
export const LIMITE_FICHIERS_PRIVES = 4 * 1024 * 1024;
const LIMITE_ENCODEE = Math.ceil(LIMITE_FICHIERS_PRIVES / 3) * 4;
const objet = valeur => valeur !== null && typeof valeur === 'object' && !Array.isArray(valeur);

function lireJson(contenu) {
  try {
    const valeur = JSON.parse(contenu.toString('utf8'));
    if (objet(valeur)) return valeur;
  } catch { /* Le lecteur utilise un message sans contenu privé. */ }
}

const descriptions = Object.freeze({
  [CLE_REGLAGES_FICHIERS]: {
    fichier: 'fichiersReglages',
    valide: v => objet(v) && (v.favoris === undefined || Array.isArray(v.favoris)) && (v.styles === undefined || objet(v.styles)) &&
      (v.etiquettes === undefined || objet(v.etiquettes)),
  },
  [CLE_PARTAGES_FICHIERS]: {
    fichier: 'fichiersPartages',
    valide: v => objet(v) && typeof v.secret === 'string' && /^[a-f0-9]{64}$/.test(v.secret) &&
      objet(v.partages) && Object.keys(v.partages).length <= 200,
  },
});

export function lireEtatFichiers(nom, valeur) {
  if (typeof valeur !== 'string' || valeur.length > LIMITE_ENCODEE) return;
  const contenu = Buffer.from(valeur, 'base64');
  try {
    if (contenu.length > LIMITE_FICHIERS_PRIVES || contenu.toString('base64') !== valeur) return;
    const donnees = lireJson(contenu);
    if (descriptions[nom].valide(donnees)) return donnees;
  } finally { contenu.fill(0); }
}

export const REGLAGES_COFFRE_FICHIERS = Object.fromEntries(Object.keys(descriptions).map(nom =>
  [nom, { limite: LIMITE_ENCODEE, valider: valeur => Boolean(lireEtatFichiers(nom, valeur)) }]));

export function cheminHistoriqueFichiers(chemins, nom) {
  return Object.hasOwn(descriptions, nom) ? chemins?.[descriptions[nom].fichier] : undefined;
}

export function migrerFichiersDansCoffre(dossier, ouvrirCoffre) {
  const chemins = cheminsDonnees(dossier);
  let nombre = 0;
  for (const [nom, { fichier, valide }] of Object.entries(descriptions)) {
    if (reprendreFichierDansCoffre({ dossier, fichier: chemins[fichier], fichierCoffre: chemins.coffre, ouvrirCoffre,
      nom, limite: LIMITE_FICHIERS_PRIVES, valider: contenu => valide(lireJson(contenu)) })) nombre++;
  }
  return nombre;
}

export function ecrireEtatFichiers(coffre, dossier, nom, etat) {
  const contenu = Buffer.from(JSON.stringify(etat));
  try {
    if (contenu.length > LIMITE_FICHIERS_PRIVES) throw new Error('Données de Fichiers trop volumineuses.');
    coffre.ecrire(nom, contenu.toString('base64'));
    try { synchroniserDossier(cheminsDonnees(dossier).coffre); }
    catch (e) { e.renomme = true; throw e; }
  } finally { contenu.fill(0); }
}
