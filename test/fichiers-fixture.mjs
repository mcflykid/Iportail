// Branche les mêmes capacités que le serveur sur la racine temporaire choisie par le test.
import { creerEspaceDocuments, etatsDocuments } from '../server/prive/espace-documents.js';
import { creerFichiers as creerExplorateur } from '../modules/fichiers/serveur/fichiers.js';
import { creerPartages as creerLiens } from '../modules/fichiers/serveur/partages.js';
export { nomValide, segments, CORBEILLE } from '../modules/fichiers/serveur/fichiers.js';

export function creerFichiers(options) {
  const etats = etatsDocuments(options.dossierDonnees, { reglages: options.coffre });
  return creerExplorateur({ documents: creerEspaceDocuments(options), reglages: etats.reglages, surChemin: options.surChemin });
}
export function creerPartages(options) {
  return creerLiens({ ...options, etat: etatsDocuments(options.dossierDonnees, { partages: options.coffre }).partages });
}
