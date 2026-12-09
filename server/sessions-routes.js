// Sessions actives (#594), Réglages > Compte et sécurité > Session. Le routeur a déjà exigé une vraie session (chemin
// « securite », jamais le mode local sans mot de passe) et arrêté une session verrouillée en 423 (#600). Cette route
// ajoute : lecture seule en GET ; révocation en POST avec origine exacte, en-tête X-CSRF de la session, et mot de passe
// redemandé hors de la fenêtre de confirmation de 15 minutes. Les identifiants envoyés sont opaques (voir auth.js) :
// ni jeton, ni empreinte, ni identifiant interne, ni adresse. Réponses privées, jamais en cache.
import { ID_OPAQUE } from './auth.js';
import { creerLimiteur, egalSansFuite, lireJson, repondreErreur, repondreJson } from './securite.js';

export const ROUTE_SESSIONS = /^\/admin\/api\/prive\/securite\/sessions(?:\/(revoquer|revoquer-autres))?$/;

export function creerRouteSessions({ auth, journal, noterConnexion, surCalcul, couperSession }) {
  // Mots de passe refusés par adresse : 5 par quart d'heure, comme les autres confirmations sensibles.
  const echecs = creerLimiteur({ max: 5, fenetreMs: 15 * 60 * 1000 });
  const cache = { 'Cache-Control': 'private, no-store' };
  const nonEnregistree = () => journal('[admin] révocation appliquée mais non enregistrée sur disque');
  return async (req, res, { action, sessionReelle, origine, ip }) => {
    if (!sessionReelle) return repondreErreur(res, 401);
    // Défense en profondeur : le routeur répond déjà 423 à une session verrouillée avant d'arriver ici.
    if (sessionReelle.verrouillee) return repondreJson(res, 423, { erreur: 'Session verrouillée' }, { 'Cache-Control': 'no-store' });
    const methode = action ? 'POST' : 'GET';
    if (req.method !== methode) { res.setHeader('Allow', methode); return repondreErreur(res, 405); }
    if (!action) return repondreJson(res, 200, { sessions: auth.listerSessions(sessionReelle.id) }, cache);

    if (req.headers.origin !== origine || !egalSansFuite(req.headers['x-csrf'] || '', sessionReelle.csrf)) return repondreErreur(res, 403);
    if (!echecs.verifier(ip).ok) return repondreErreur(res, 429);
    let corps;
    try { corps = await lireJson(req, 1024); } catch { return repondreErreur(res, 400); }
    if (!corps || typeof corps !== 'object' || Array.isArray(corps)) return repondreErreur(res, 400);
    let cible = null;
    if (action === 'revoquer') {
      if (typeof corps.session !== 'string' || !ID_OPAQUE.test(corps.session)) return repondreErreur(res, 400);
      cible = auth.idInterne(sessionReelle.id, corps.session);
      if (!cible) return repondreErreur(res, 404);
      // La session courante se ferme par « Se déconnecter », jamais par révocation.
      if (cible === sessionReelle.id) return repondreJson(res, 400, { erreur: 'Utilisez « Se déconnecter » pour cette session.' }, cache);
    }

    // Même règle que les autres opérations sensibles : sans mot de passe dans la fenêtre de 15 minutes, sinon redemandé.
    const ok = await auth.confirmer(sessionReelle.jeton, corps.motDePasse, { calculer: (f) => surCalcul(res, f) });
    if (ok === undefined || res.writableEnded) return;
    if (!ok) {
      echecs.echec(ip);
      return repondreJson(res, 400, { erreur: 'Mot de passe incorrect.', motDePasseRequis: true }, cache);
    }
    echecs.reussite(ip);

    if (action === 'revoquer-autres') {
      const { fermees, enregistree } = auth.revoquerAutresSessions(sessionReelle.id);
      if (!enregistree) nonEnregistree();
      for (const id of fermees) couperSession(id, req, res);
      if (fermees.length) noterConnexion('reglage', req, true, `Sessions révoquées : ${fermees.length} autre${fermees.length > 1 ? 's' : ''}`);
      return repondreJson(res, 200, { revoquees: fermees.length }, cache);
    }
    const fermee = auth.revoquerSession(cible);
    if (!fermee) return repondreErreur(res, 404);              // fermée entre-temps (expiration, autre appareil)
    if (!fermee.enregistree) nonEnregistree();
    couperSession(fermee.id, req, res);
    noterConnexion('reglage', req, true, 'Session révoquée : ' + [fermee.appareil, fermee.navigateur].filter(Boolean).join(', '));
    return repondreJson(res, 200, { revoquees: 1 }, cache);
  };
}
