// L'hôte n'ouvre le moteur qu'à la première requête ou au démarrage de la collecte.
import { creerMoteur } from './serveur/index.js';
import { servirActualites, servirImageActualites } from './serveur/http.js';

export function ouvrirMoteur({ dossier, journal, ...opts }) {
  return {
    moteur: creerMoteur({ dossier, journal, ...opts }),
    servir: servirActualites,
    servirImage: servirImageActualites,
  };
}
