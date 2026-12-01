import { cheminsDonnees } from '../../chemins-donnees.js';
import { lireSourcePrivee, reprendreFichierDansCoffre } from '../../stockage/reprise-coffre.js';

export const CLE_ALIAS_LUMIERES = 'MAISON_ALIAS_LUMIERES';
export const LIMITE_ALIAS_LUMIERES = 64 * 1024;
const ID_ANCIEN = /^light\.[a-z0-9_]{1,80}$/;
const ID_NATIF = /^(?:hue:[a-f0-9-]{36}|aidot:[a-zA-Z0-9_-]{1,80})$/;

function analyser(contenu) {
  let donnees;
  try { donnees = JSON.parse(contenu.toString('utf8')); } catch { return; }
  if (donnees?.version !== 1 || !donnees.aliases || typeof donnees.aliases !== 'object' || Array.isArray(donnees.aliases)) return;
  const entrees = Object.entries(donnees.aliases).slice(0, 256)
    .filter(([ancien, natif]) => ID_ANCIEN.test(ancien) && typeof natif === 'string' && ID_NATIF.test(natif));
  const comptes = new Map();
  for (const [, natif] of entrees) comptes.set(natif, (comptes.get(natif) ?? 0) + 1);
  return Object.fromEntries(entrees.filter(([, natif]) => comptes.get(natif) === 1));
}

export function aliasEncodesValides(valeur) {
  if (typeof valeur !== 'string' || valeur.length > Math.ceil(LIMITE_ALIAS_LUMIERES / 3) * 4) return false;
  const contenu = Buffer.from(valeur, 'base64');
  return contenu.length <= LIMITE_ALIAS_LUMIERES && contenu.toString('base64') === valeur && Boolean(analyser(contenu));
}

// Tant que la reprise est bloquée, le fichier historique reste la source utilisée.
export async function lireAliasLumieres(dossierDonnees, coffre) {
  if (!dossierDonnees) return {};
  try {
    const brut = lireSourcePrivee(dossierDonnees, cheminsDonnees(dossierDonnees).maisonAlias, LIMITE_ALIAS_LUMIERES);
    if (brut) return analyser(brut) ?? {};
    const valeur = coffre?.lire(CLE_ALIAS_LUMIERES);
    return typeof valeur === 'string' ? analyser(Buffer.from(valeur, 'base64')) ?? {} : {};
  } catch { return {}; }
}

export function migrerAliasLumieres(dossier, ouvrirCoffre) {
  const { maisonAlias: fichier, coffre: fichierCoffre } = cheminsDonnees(dossier);
  return reprendreFichierDansCoffre({ dossier, fichier, fichierCoffre, ouvrirCoffre,
    nom: CLE_ALIAS_LUMIERES, limite: LIMITE_ALIAS_LUMIERES, valider: contenu => Boolean(analyser(contenu)) });
}

// Seules les identités AiDot stables passent automatiquement. Les doublons sont écartés.
export function creerAliasDepuisRegistre(registre) {
  const groupes = new Map();
  for (const entree of (Array.isArray(registre?.data?.entities) ? registre.data.entities : [])) {
    const ancien = entree?.entity_id, natif = typeof entree?.unique_id === 'string' ? 'aidot:' + entree.unique_id : '';
    if (!ID_ANCIEN.test(ancien ?? '') || entree.platform !== 'aidot' || !ID_NATIF.test(natif)) continue;
    const liste = groupes.get(ancien) ?? [];
    liste.push(natif);
    groupes.set(ancien, liste);
  }
  const alias = {}, usages = new Map();
  for (const [ancien, natifs] of groupes) {
    if (new Set(natifs).size !== 1) continue;
    const natif = natifs[0];
    usages.set(natif, (usages.get(natif) ?? 0) + 1);
    alias[ancien] = natif;
  }
  for (const [ancien, natif] of Object.entries(alias)) if (usages.get(natif) !== 1) delete alias[ancien];
  return alias;
}
