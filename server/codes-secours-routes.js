// Nouveaux codes de secours depuis Réglages > Compte. Le routeur a déjà exigé une vraie session (chemin « securite ») et
// le jeton CSRF ; cette route ajoute l'origine exacte, la réauthentification (mot de passe + code à 6 chiffres actuel)
// et deux plafonds : les essais ratés par adresse, et le nombre de renouvellements réussis.
import { creerLimiteur, lireJson, repondreErreur, repondreJson } from './securite.js';

export const CHEMIN_CODES_SECOURS = '/admin/api/prive/securite/codes-secours';

export function creerRouteCodesSecours({ auth, journal, noterConnexion, surCalcul }) {
  const echecs = creerLimiteur({ max: 5, fenetreMs: 15 * 60 * 1000 });
  const renouvellements = creerLimiteur({ max: 3, fenetreMs: 60 * 60 * 1000 });
  const cache = { 'Cache-Control': 'private, no-store' };
  return async (req, res, { sessionReelle, origine, ip }) => {
    if (!sessionReelle) return repondreErreur(res, 401);
    if (req.method !== 'POST') { res.setHeader('Allow', 'POST'); return repondreErreur(res, 405); }
    if (req.headers.origin !== origine) return repondreErreur(res, 403);
    if (!auth.exiger2fa) return repondreErreur(res, 404);
    if (!echecs.verifier(ip).ok || !renouvellements.verifier('compte').ok) return repondreErreur(res, 429);
    let corps;
    try { corps = await lireJson(req, 1024); } catch { return repondreErreur(res, 400); }
    const secours = await surCalcul(res, () => auth.renouvelerSecours(corps?.motDePasse, corps?.codeTotp));
    if (res.writableEnded) return;
    if (!secours) {
      echecs.echec(ip);
      return repondreJson(res, 400, { erreur: 'Mot de passe ou code à 6 chiffres incorrect.' }, cache);
    }
    echecs.reussite(ip);
    renouvellements.echec('compte');
    journal('[admin] Nouveaux codes de secours créés ; les anciens ne fonctionnent plus.');
    noterConnexion('reglage', req, true, 'Nouveaux codes de secours créés');
    return repondreJson(res, 200, { secours }, cache);
  };
}
