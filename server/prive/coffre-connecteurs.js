import { createHash } from 'node:crypto';
import { readdirSync, unlinkSync } from 'node:fs';
import { join } from 'node:path';
import { cheminsDonnees } from '../chemins-donnees.js';
import { adresseValide, validerDefinition } from '../catalogue/validation.js';
import { preparerSourcePrivee, synchroniserDossier } from '../stockage/reprise-coffre.js';
import { origineAutorisee } from './sources/destinations.js';

export const CLE_CONNECTEURS = 'PORTAIL_DEFINITIONS_CONNECTEURS';
export const NOM_ACCES_CONNECTEUR = /^BOUTIQUE_[A-F0-9]{20}_TOKEN$/;
const LIMITE = 192 * 1024;
const MAX = 64;
const LIMITE_DEFINITION = 32 * 1024;
export const LIMITE_CONNECTEURS_ENCODES = Math.ceil(LIMITE / 3) * 4;
const NOM = /^[a-z][a-z0-9-]{1,39}\.json$/;
const erreur = () => new Error('Définitions de connecteurs invalides.');
const empreinte = octets => createHash('sha256').update(octets).digest('hex');

export function lireConnecteurs(valeur) {
  if (valeur === undefined) return new Map();
  const octets = Buffer.from(valeur, 'base64');
  if (octets.length > LIMITE || octets.toString('base64') !== valeur) throw erreur();
  const document = JSON.parse(octets);
  if (document?.v !== 1 || Object.keys(document).length !== 2 ||
    !Array.isArray(document.definitions) || document.definitions.length > MAX) throw erreur();
  const resultat = new Map(document.definitions.map(definition => {
    const def = validerDefinition(definition);
    if (Buffer.byteLength(JSON.stringify(definition)) > LIMITE_DEFINITION) throw erreur();
    return [def.id, def];
  }));
  if (resultat.size !== document.definitions.length) throw erreur();
  return resultat;
}

export function connecteursValides(valeur) {
  try { return lireConnecteurs(valeur).size > 0; }
  catch { return false; }
}

export function destinationConnecteurAutorisee(env, id, adresse) {
  const variable = 'BOUTIQUE_' + id.toUpperCase().replaceAll('-', '_') + '_URL';
  return adresseValide(adresse) && origineAutorisee(env, variable, adresse);
}

export function reprendreConnecteurs(dossier, coffre) {
  const { catalogueSources, coffre: fichierCoffre } = cheminsDonnees(dossier);
  let noms;
  try { noms = readdirSync(catalogueSources).filter(nom => NOM.test(nom)).sort(); }
  catch (e) { if (e.code === 'ENOENT') return; throw e; }
  const definitions = lireConnecteurs(coffre.lire(CLE_CONNECTEURS));
  const reprises = [];
  for (const nom of noms) {
    const chemin = join(catalogueSources, nom);
    try {
      const source = preparerSourcePrivee(dossier, chemin, LIMITE_DEFINITION);
      if (!source) continue;
      const def = validerDefinition(JSON.parse(source.contenu));
      if (nom !== def.id + '.json') continue;
      definitions.set(def.id, def);
      reprises.push({ source, chemin });
    } catch { /* Les fichiers déjà refusés par le catalogue restent à disposition de l’exploitant. */ }
  }
  if (!reprises.length) return;
  const contenu = Buffer.from(JSON.stringify({ v: 1, definitions: [...definitions].sort(([a], [b]) => a.localeCompare(b)).map(([, def]) => def) }));
  const valeur = contenu.toString('base64');
  if (!connecteursValides(valeur)) throw erreur();
  if (coffre.lire(CLE_CONNECTEURS) !== valeur) coffre.ecrire(CLE_CONNECTEURS, valeur);
  const relue = coffre.relireReglage(CLE_CONNECTEURS);
  if (!relue || empreinte(Buffer.from(relue, 'base64')) !== empreinte(contenu)) throw erreur();
  synchroniserDossier(fichierCoffre);
  for (const { source } of reprises) source.verifier();
  for (const { source, chemin } of reprises) {
    source.verifier();
    unlinkSync(chemin);
    synchroniserDossier(chemin);
  }
}
