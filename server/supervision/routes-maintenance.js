// Routes d'écriture de la maintenance par service (POST pose, DELETE lève). La session, l'origine exacte et le jeton CSRF
// sont contrôlés en amont par le routeur ; ce module ne gère que la méthode et le corps.
import { lireJson, repondreErreur, repondreJson } from '../securite.js';

const CHEMIN = /^\/admin\/api\/prive\/services-supervises\/([a-z][a-z0-9-]{0,39})\/maintenance$/;
export const idMaintenance = (chemin) => CHEMIN.exec(chemin)?.[1];

export async function repondreMaintenance(req, res, id, suivi) {
  if (!['POST', 'DELETE'].includes(req.method)) {
    res.setHeader('Allow', 'POST, DELETE');
    return repondreErreur(res, 405);
  }
  const cache = { 'Cache-Control': 'no-store' };
  try {
    if (req.method === 'DELETE') return suivi.leverMaintenance(id) ? repondreJson(res, 200, { ok: true }, cache) : repondreErreur(res, 404);
    const corps = await lireJson(req, 256).catch(() => null);
    const pose = Number.isInteger(corps?.minutes) ? suivi.mettreEnMaintenance(id, corps.minutes) : null;
    return pose ? repondreJson(res, 200, { ok: true, jusqua: pose.jusqua }, cache) : repondreErreur(res, 400);
  } catch { return repondreErreur(res, 503); }
}
