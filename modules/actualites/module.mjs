// L'hôte n'ouvre le moteur qu'à la première requête ou au démarrage de la collecte.
import { creerMoteur } from './serveur/index.js';
import { servirActualites, servirImageActualites, servirSelectionActualites } from './serveur/http.js';
import { repondreErreur } from '../../server/socle.js';

const ARTICLES = '/admin/api/prive/actualites/articles';

export function creerModule({ ouvrirActualites }) {
  return {
    ouvrirMoteur,
    accepte: (chemin, methode) => chemin === ARTICLES && methode === 'POST',
    async servir(req, res) {
      const service = await ouvrirActualites();
      return service ? servirSelectionActualites(service.moteur, req, res) : repondreErreur(res, 503);
    },
  };
}

export function ouvrirMoteur({ dossier, journal, ...opts }) {
  return {
    moteur: creerMoteur({ dossier, journal, ...opts }),
    servir: servirActualites,
    servirImage: servirImageActualites,
  };
}
