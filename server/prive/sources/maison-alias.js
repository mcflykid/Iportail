import { cheminsDonnees } from '../../chemins-donnees.js';
import { readFile } from 'node:fs/promises';

const ID_ANCIEN = /^light\.[a-z0-9_]{1,80}$/;
const ID_NATIF = /^(?:hue:[a-f0-9-]{36}|aidot:[a-zA-Z0-9_-]{1,80})$/;

// L'import est un instantané local hors ligne : les lecteurs n'ouvrent jamais Home Assistant.
export async function lireAliasLumieres(dossierDonnees) {
  if (!dossierDonnees) return {};
  try {
    const brut = await readFile(cheminsDonnees(dossierDonnees).maisonAlias, 'utf8');
    if (Buffer.byteLength(brut, 'utf8') > 64 * 1024) return {};
    const donnees = JSON.parse(brut);
    if (donnees?.version !== 1 || !donnees.aliases || typeof donnees.aliases !== 'object' || Array.isArray(donnees.aliases)) return {};
    const entrees = Object.entries(donnees.aliases).slice(0, 256)
      .filter(([ancien, natif]) => ID_ANCIEN.test(ancien) && typeof natif === 'string' && ID_NATIF.test(natif));
    const comptes = new Map();
    for (const [, natif] of entrees) comptes.set(natif, (comptes.get(natif) ?? 0) + 1);
    const resultat = {};
    for (const [ancien, natif] of entrees) if (comptes.get(natif) === 1) resultat[ancien] = natif;
    return resultat;
  } catch { return {}; }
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
