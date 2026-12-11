// L'hôte n'ouvre le moteur qu'à la première requête ou au démarrage de la collecte.
import { creerMoteur } from './serveur/index.js';
import { servirActualites, servirSelectionActualites } from './serveur/http.js';
import { repondreErreur } from '../../server/socle.js';

const PREFIXE = '/admin/api/prive/actualites/';
const ARTICLES = PREFIXE + 'articles';

export function creerModule({ preparerMoteur, journal }) {
  let service, collecte;
  function ouvrirActualites() {
    if (!service && preparerMoteur) {
      service = Promise.resolve().then(async () => ({
        moteur: creerMoteur(await preparerMoteur()),
      })).catch(() => { service = null; journal?.('[actualites] Stockage indisponible.'); return null; });
    }
    return service ?? Promise.resolve(null);
  }
  async function lecture() {
    const actif = await ouvrirActualites();
    if (!actif) return null;
    const { lister, lire, image } = actif.moteur.publication;
    return Object.freeze({ lister, lire, image });
  }
  function demarrer() {
    if (!collecte && preparerMoteur) {
      const attente = ouvrirActualites();
      collecte = attente;
      return attente.then(service => {
        if (collecte === attente) {
          if (service) service.moteur.demarrer();
          else collecte = null;
        }
      });
    }
  }
  async function suspendre() {
    const attente = collecte;
    collecte = null;
    (await attente)?.moteur.arreter();
  }
  return {
    ouvrirActualites, lecture, demarrer, suspendre, arreter: suspendre,
    accepte: (chemin, methode) => chemin === ARTICLES && methode === 'POST',
    accepteLectureEssai(chemin) {
      return chemin.startsWith(PREFIXE) && !/^(?:vues|import-opml)(?:\/|$)/.test(chemin.slice(PREFIXE.length));
    },
    async servirApresBarriere(req, res, { chemin, parametres, sessionId }) {
      const service = await ouvrirActualites();
      return service ? servirActualites(service.moteur, req, res, chemin.slice(PREFIXE.length), parametres, sessionId)
        : repondreErreur(res, 503);
    },
    async servir(req, res) {
      const service = await ouvrirActualites();
      return service ? servirSelectionActualites(service.moteur, req, res) : repondreErreur(res, 503);
    },
  };
}
