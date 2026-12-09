// Route privée de la fiche d’un jeu de console (#877, #844) : lecture seule, identifiant de catalogue validé,
// trophées ou succès lus par la source privée (jamais d’adresse tierce ni de jeton dans la réponse).
import { repondreErreur, repondreJson } from '../securite.js';

const CLES = { playstation: /^NPWR\d{5}_\d{2}$/, xbox: /^\d{1,10}$/ };
const ENTETES = { 'Cache-Control': 'private, no-store' };

export function creerRouteJeuConsole(id, lireJeuConsole) {
  const motif = new RegExp('^/admin/api/prive/' + id + '/jeu/([^/]{1,20})$');
  return {
    accepte: (chemin) => motif.test(chemin),
    async servir(req, res, url) {
      if (!['GET', 'HEAD'].includes(req.method)) {
        res.setHeader('Allow', 'GET, HEAD');
        return repondreErreur(res, 405);
      }
      const cle = motif.exec(url.pathname)?.[1];
      if (!cle || !CLES[id].test(cle) || !lireJeuConsole) return repondreErreur(res, 404);
      try {
        const fiche = await lireJeuConsole(id, cle);
        if (!fiche) return repondreErreur(res, 404);
        return repondreJson(res, 200, { elements: fiche.elements }, ENTETES);
      } catch {
        // Ni message ni cause de la source : ils pourraient contenir un détail de session.
        return repondreErreur(res, 503);
      }
    },
  };
}
