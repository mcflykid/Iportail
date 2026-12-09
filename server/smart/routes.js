// Route privée GET /admin/api/prive/smart (#753). La session réelle est exigée en amont par le routeur (liste des routes à
// session obligatoire) ; ce module ne gère que la méthode, l'app Serveur active et la réponse hors cache.
import { repondreErreur, repondreJson } from '../securite.js';

export const CHEMIN_SMART = '/admin/api/prive/smart';

export function repondreSmart(req, res, etat, appServeurActive) {
if (!appServeurActive) return repondreErreur(res, 404);
  if (!['GET', 'HEAD'].includes(req.method)) {
    res.setHeader('Allow', 'GET, HEAD');
    return repondreErreur(res, 405);
  }
  return repondreJson(res, 200, etat.lire(), { 'Cache-Control': 'no-store' });
}
export { etatSmartProcessus } from './etat.js';
