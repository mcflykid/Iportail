// L’import OPML hors ligne et ses tests branchent le lecteur sur le même volume que le serveur.
import { persistanceActualites } from '../server/prive/persistance-actualites.js';
import { creerMoteur as creerLecteur } from '../modules/actualites/serveur/index.js';
import { ouvrirStockage as ouvrirDepot } from '../modules/actualites/serveur/stockage.js';
export { lireFlux, telechargerFlux, importerOpml, exporterOpml, decouvrirFlux } from '../modules/actualites/serveur/index.js';

export function creerMoteur({ dossier, coffre, quota, ...options }) {
  return creerLecteur({ ...options, persistance: persistanceActualites(dossier, coffre, quota) });
}
export function ouvrirStockage(dossier, horloge, { coffre } = {}) {
  return ouvrirDepot(persistanceActualites(dossier, coffre), horloge);
}
