import { cheminsDonnees } from '../chemins-donnees.js';
import { lireSourcePrivee, reprendreFichierDansCoffre, synchroniserDossier } from '../stockage/reprise-coffre.js';

export const CLE_CATALOGUE = 'CATALOGUE_CHOIX_APPS';
export const MIGRATION_HP = 'hp-optionnel';
export const INITIALISATION_APPS = 'apps-au-choix';
const LIMITE_CATALOGUE = 64 * 1024;
const LIMITE_ENCODEE = Math.ceil(LIMITE_CATALOGUE / 3) * 4;
const ID = /^[a-z][a-z0-9-]*$/;

function analyser(contenu) {
  try {
    const etat = JSON.parse(contenu.toString('utf8'));
    if (!etat || typeof etat !== 'object' || Array.isArray(etat) ||
        (etat.version !== undefined && etat.version !== 1) ||
        (etat.rev !== undefined && (!Number.isSafeInteger(etat.rev) || etat.rev < 0))) return;
    if (!['installes', 'desactives', 'migrations'].every(nom => etat[nom] === undefined ||
        (Array.isArray(etat[nom]) && etat[nom].every(id => typeof id === 'string' && ID.test(id))))) return;
    return etat;
  } catch { /* Le lecteur affiche un diagnostic sans contenu. */ }
}

export function lireCatalogueEncode(valeur) {
  if (typeof valeur !== 'string' || valeur.length > LIMITE_ENCODEE) return;
  const contenu = Buffer.from(valeur, 'base64');
  if (contenu.length <= LIMITE_CATALOGUE && contenu.toString('base64') === valeur) return analyser(contenu);
}

function etatAutomatique(valeur, exportation = false) {
  const etat = lireCatalogueEncode(valeur);
  const migrations = etat?.migrations ?? [];
  return Boolean(etat && ((etat.rev ?? 0) <= 1) && !etat.installes?.length &&
    (migrations.includes(INITIALISATION_APPS) || (!exportation && !etat.desactives?.length)) &&
    migrations.every(id => id === MIGRATION_HP || id === INITIALISATION_APPS));
}

export const CATALOGUE_COFFRE = Object.freeze({
  limite: LIMITE_ENCODEE,
  valider: lireCatalogueEncode,
  estDefaut: valeur => etatAutomatique(valeur),
  omettreExport: valeur => etatAutomatique(valeur, true),
});

export function catalogueHistoriqueEnConflit(dossier, fichier, valeur) {
  let contenu;
  try {
    contenu = lireSourcePrivee(dossier, fichier, LIMITE_CATALOGUE);
    return Boolean(contenu && contenu.toString('base64') !== valeur);
  } catch { return true; }
  finally { contenu?.fill(0); }
}

export function migrerCatalogueApps(dossier, ouvrirCoffre, { hpDeplace = false } = {}) {
  const { catalogueModules: fichier, coffre: fichierCoffre } = cheminsDonnees(dossier);
  const encoder = hpDeplace ? contenu => {
    const etat = analyser(contenu);
    const migrations = etat.migrations ?? [];
    if (migrations.includes(MIGRATION_HP)) return contenu.toString('base64');
    const suivant = {
      ...etat,
      rev: (etat.rev ?? 0) + 1,
      installes: [...new Set([...(etat.installes ?? []), 'hp'])],
      migrations: [...migrations, MIGRATION_HP],
    };
    return Buffer.from(JSON.stringify(suivant)).toString('base64');
  } : undefined;
  return reprendreFichierDansCoffre({ dossier, fichier, fichierCoffre, ouvrirCoffre,
    nom: CLE_CATALOGUE, limite: LIMITE_CATALOGUE, valider: contenu => Boolean(analyser(contenu)), encoder });
}

export function ecrireCatalogueCoffre(coffre, dossier, etat) {
  coffre.ecrire(CLE_CATALOGUE, Buffer.from(JSON.stringify(etat)).toString('base64'));
  synchroniserDossier(cheminsDonnees(dossier).coffre);
}
