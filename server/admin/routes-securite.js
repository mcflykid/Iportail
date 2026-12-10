// Routes privées de la sécurité du compte : codes de secours, sessions, journal des connexions, mot de passe (#811).
import { decrireConnexion, EVENEMENTS_JOURNAL } from '../prive/journal-connexions.js';
import { detailConnexion } from '../prive/alertes-securite.js';
import { texteDetailConnexion } from '../supervision/centre-notifications.js';
import { writeFileSync } from 'node:fs';
import { randomBytes } from 'node:crypto';
import { repondreJson, repondreErreur, lireJson } from '../securite.js';
import { cookieSession } from '../auth.js';
import { CHEMIN_CODES_SECOURS, creerRouteCodesSecours } from '../codes-secours-routes.js';
import { ROUTE_SESSIONS, creerRouteSessions } from '../sessions-routes.js';
import { NON_TRAITEE } from '../routes-commun.js';

export function creerRoutesSecurite(app) {
  const { auth, journal, noterConnexion, surCalcul, couperSession } = app;
  const routeCodesSecours = creerRouteCodesSecours({ auth, journal, noterConnexion, surCalcul });
  const sessionsActives = creerRouteSessions({ auth, journal, noterConnexion, surCalcul, couperSession });

  async function apresBarriere({ req, res, chemin, parametres, ipComplete, ip, sessionReelle }) {
    const { origineAdmin, annoncesLan, connexions, lireRepere, cookieRepere, modules, verrouCompte, sansAuth, essaiLocal,
      fichierOuvert, limiteurConnexion, proxyFiable, autorises, notifieur, cookieSecurise } = app;
    // Codes de secours et sessions actives : vraie session, origine exacte et CSRF pour toute écriture (fichiers dédiés).
    if (chemin === CHEMIN_CODES_SECOURS) return routeCodesSecours(req, res, { sessionReelle, origine: origineAdmin(req), ip });
    const routeSessions = ROUTE_SESSIONS.exec(chemin);
    if (routeSessions) return sessionsActives(req, res, { action: routeSessions[1], sessionReelle, origine: origineAdmin(req), ip });
    if (chemin === '/admin/api/prive/appareils-detectes' && req.method === 'GET')
      return repondreJson(res, 200, { appareils: annoncesLan.lire() }, { 'Cache-Control': 'no-store' });
    if (chemin === '/admin/api/prive/securite/nouveautes' && req.method === 'GET') {
      if (!sessionReelle || !connexions) return repondreErreur(res, 401);
      // Un appareil sans repère (session ouverte avant cette version, cookies effacés) en reçoit un et voit les 7 derniers jours.
      const repere = lireRepere(req), nouveau = repere ? '' : randomBytes(32).toString('hex');
      try {
        const vue = connexions.nouveautes(connexions.empreinteAppareil(repere || nouveau));
        return repondreJson(res, 200, vue, { 'Cache-Control': 'private, no-store', ...(nouveau && { 'Set-Cookie': cookieRepere(nouveau) }) });
      } catch { return repondreErreur(res, 503); }
    }
    if (chemin === '/admin/api/prive/securite/nouveautes/vu' && req.method === 'POST') {
      if (!sessionReelle || !connexions) return repondreErreur(res, 401);
      const repere = lireRepere(req);
      let corps;
      try { corps = await lireJson(req, 128); } catch { return repondreErreur(res, 400); }
      if (!repere || !Number.isSafeInteger(corps?.id) || corps.id < 0) return repondreErreur(res, 400);
      try { connexions.marquerVu(connexions.empreinteAppareil(repere), corps.id); }
      catch { return repondreErreur(res, 503); }
      return repondreJson(res, 200, { ok: true }, { 'Cache-Control': 'no-store' });
    }
    if (chemin === '/admin/api/prive/journal-connexions') {
      if (req.method !== 'GET') return repondreErreur(res, 405);
      const jours = Number(parametres.get('jours') ?? 7), type = parametres.get('type') ?? '';
      const recherche = (parametres.get('q') ?? '').trim(), avant = Number(parametres.get('avant') ?? 0);
      const limite = Number(parametres.get('limite') ?? 50);
      if (![1,7].includes(jours) || !(type === '' || EVENEMENTS_JOURNAL.includes(type)) ||
          recherche.length > 80 || !Number.isSafeInteger(avant) || avant < 0 ||
          !Number.isInteger(limite) || limite < 1 || limite > 50) return repondreErreur(res, 400);
      try {
        const atelier3d = modules.get('atelier3d')?.diagnosticMigrationMqtt?.();
        return repondreJson(res, 200, { ...connexions.lire({ jours, type, recherche, avant, limite }),
          sessionsOuvertes: auth.nombreSessions(), sessionDepuis: sessionReelle?.depuis ?? null,
          compteProtegeJusqua: verrouCompte.jusqua('compte'),
          ...(atelier3d && { diagnostics: { atelier3d } }),
        }, { 'Cache-Control': 'private, no-store' });
      } catch { return repondreErreur(res, 503); }
    }
    if (chemin === '/admin/api/journal-acces' && req.method === 'GET') return repondreJson(res, 200, { secoursRestants: auth.secoursRestants() }, { 'Cache-Control': 'no-store' });
    if (chemin === '/admin/api/securite/mot-de-passe-requis' && req.method === 'POST') {
      if (sansAuth || !essaiLocal(req)) return repondreJson(res, 403, { erreur: 'Réglage indisponible sur ce serveur.' });
      if (!auth.configure()) return repondreJson(res, 400, { erreur: 'Définissez d’abord un mot de passe.' });
      const c = await lireJson(req, 4096);
      if (typeof c?.requis !== 'boolean') return repondreJson(res, 400, { erreur: 'Demande invalide.' });
      const ecrire = (actif) => { writeFileSync(fichierOuvert, JSON.stringify({ actif }), { mode: 0o600 }); app.ouvertPersistant = actif; };
      if (c.requis === false) {
        const lim = limiteurConnexion.verifier('m:' + ip);
        if (!lim.ok) return repondreErreur(res, 429);
        const ok = await surCalcul(res, () => auth.verifierMotDePasse(c.motDePasse));
        if (ok === undefined || res.writableEnded) return;
        if (!ok) { limiteurConnexion.echec('m:' + ip); return repondreJson(res, 400, { erreur: 'Mot de passe incorrect.' }); }
        ecrire(true); journal('[admin] ⚠ Mot de passe DÉSACTIVÉ depuis ' + ipComplete);
        const depuis = texteDetailConnexion(detailConnexion(decrireConnexion(req, { proxyFiable, autorises }), 'mot-de-passe'));
        notifieur.envoyer(`Serveur : le mot de passe de l’administration a été désactivé (poste local)${depuis ? ' · ' + depuis : ''}.`, { priorite: 'refus' });
        return repondreJson(res, 200, { ok: true, sansAuth: true });
      }
      ecrire(false); journal('[admin] Mot de passe réactivé.');
      return repondreJson(res, 200, { ok: true, sansAuth: false, reconnexion: !sessionReelle });
    }
    if (chemin === '/admin/api/mot-de-passe' && req.method === 'POST') {
      const lim = limiteurConnexion.verifier('m:' + ip);
      if (!lim.ok) return repondreErreur(res, 429);
      const c = await lireJson(req, 4096);
      const r = await surCalcul(res, () => auth.changer(c?.actuel, c?.nouveau));
      if (!r || res.writableEnded) return;
      if (!r.ok) { limiteurConnexion.echec('m:' + ip); return repondreJson(res, 400, { erreur: r.erreur }); }
      const nouvelle = auth.creerSession(decrireConnexion(req, { proxyFiable, autorises }));
      return repondreJson(res, 200, { ok: true, csrf: nouvelle.csrf }, { 'Set-Cookie': cookieSession(auth.nomCookie, nouvelle.jeton, { maxAgeS: nouvelle.maxAgeS, secure: cookieSecurise }) });
    }
    return NON_TRAITEE;
  }
  return { apresBarriere };
}
