// Connexion, installation et reprise du mode local avant la barrière ; déconnexion après (#811).
import { decrireConnexion } from '../prive/journal-connexions.js';
import { detailConnexion } from '../prive/alertes-securite.js';
import { randomBytes } from 'node:crypto';
import { repondreJson, repondreErreur, lireJson } from '../securite.js';
import { cookieSession, cookieEfface } from '../auth.js';
import { NON_TRAITEE } from '../routes-commun.js';

export function creerRoutesConnexion(app) {

  async function avantBarriere({ req, res, chemin, ip, sessionReelle, s, ouvert }) {
    const { modeLocalPermis, choixVisiteurLocal, cookieSecurise, auth, sansAuth, essaiLocal, production, limiteurConnexion,
      surCalcul, appareilConfiance, lireRepere, verrouConnexion, limiteurGlobal, verrouCompte, noterConnexion, alerter,
      compterEchec, proxyFiable, autorises, connexions, supervision, journal, cookieAppareil, cookieRepere } = app;
    if (chemin === '/admin/api/reprendre-local' && req.method === 'POST') {
      if (!req.headers.origin || !modeLocalPermis(req, true) || !choixVisiteurLocal(req)) return repondreErreur(res, 403);
      return repondreJson(res, 200, { ok: true }, { 'Cache-Control': 'no-store', 'Set-Cookie': cookieEfface('nexus_visiteur_local', { secure: cookieSecurise }) });
    }

    if (chemin === '/admin/api/etat' && req.method === 'GET') {
      return repondreJson(res, 200, {
        configure: modeLocalPermis(req) || auth.configure(), ...(choixVisiteurLocal(req) && modeLocalPermis(req) ? { repriseLocale: true } : {}), connecte: Boolean(s), csrf: s?.csrf ?? null,
        exige2fa: !ouvert && auth.exiger2fa, utilisateur: !ouvert && auth.utilisateurRequis(),
        sansAuth: ouvert, modifiable: !sansAuth && essaiLocal(req) && auth.configure(), verrouillee: sessionReelle?.verrouillee ?? false, confirmationRestanteMs: sessionReelle ? auth.confirmationRestante(sessionReelle.jeton) : 0,
        ...(sessionReelle ? { nomAdministrateur: auth.nomUtilisateur() } : {}),
      }, { 'Cache-Control': 'no-store' });
    }
    if (chemin === '/admin/api/installer' && req.method === 'POST') {
      if (production && !req.headers.origin) return repondreErreur(res, 403);
      if (!limiteurConnexion.verifier('i:' + ip).ok) return repondreErreur(res, 429);
      const c = await lireJson(req, 4096);
      if (typeof c?.motDePasse !== 'string' || c.motDePasse !== c.confirmationMotDePasse) {
        return repondreJson(res, 400, { erreur: 'Les mots de passe ne correspondent pas' }, { 'Cache-Control': 'no-store' });
      }
      const r = await surCalcul(res, () => auth.installer(c.code, c.motDePasse, c.utilisateur));
      if (!r || res.writableEnded) return;
      if (!r.ok) { limiteurConnexion.echec('i:' + ip); return repondreJson(res, 400, { erreur: r.erreur }); }
      return repondreJson(res, 200, { ok: true, totp: r.totp });
    }
    if (chemin === '/admin/api/installer/confirmer' && req.method === 'POST') {
      if (production && !req.headers.origin) return repondreErreur(res, 403);
      if (!limiteurConnexion.verifier('i:' + ip).ok) return repondreErreur(res, 429);
      const c = await lireJson(req, 4096);
      const r = await auth.confirmerInstallation(c?.code, c?.codeTotp);
      if (!r.ok) { limiteurConnexion.echec('i:' + ip); return repondreJson(res, 400, { erreur: r.erreur }); }
      return repondreJson(res, 200, { ok: true, secours: r.secours });
    }

    if (chemin === '/admin/api/connexion' && req.method === 'POST') {
      const methode = auth.exiger2fa ? 'double' : 'mot-de-passe';
      // Appareil de confiance : son propre compteur, hors plafond global et hors verrou du compte (voir cleAppareils).
      const appareil = appareilConfiance(req);
      // Repère de l’appareil : un essai refusé ne reçoit jamais de cookie ; le repère n’est posé qu’à la réussite.
      // Les essais d’un appareil déjà repéré (fautes de frappe comprises) ne lui sont pas présentés comme venus d’ailleurs.
      const repereConnu = lireRepere(req), repere = repereConnu || randomBytes(32).toString('hex');
      const cle = appareil ? 'a:' + appareil : 'c:' + ip;
      const c = await lireJson(req, 4096);
      // Code de secours (format reconnu) : il échappe au verrou du compte et au plafond global, pas à celui de son adresse.
      const secours = !appareil && typeof c?.code2fa === 'string' && /^[A-Za-z0-9-]{11}$/.test(c.code2fa.trim());
      const nomAdmin = auth.nomUtilisateur?.() ?? '';
      const visant = !appareil && !secours && (!auth.utilisateurRequis?.() ||
        (typeof c?.utilisateur === 'string' && nomAdmin && c.utilisateur.trim().toLowerCase() === nomAdmin.toLowerCase()));
      const libre = { ok: true };
      const verrous = [
        verrouConnexion.verifier(cle),
        appareil || secours ? libre : limiteurGlobal.verifier('g'),
        visant ? verrouCompte.verifier('compte') : libre,
      ];
      const bloque = verrous.find((v) => !v.ok);
      if (bloque) {
        noterConnexion('blocage', req, false, '', methode, repereConnu); alerter('blocage', req, methode); compterEchec();
        const minutes = Math.max(1, Math.ceil(bloque.reessayerMs / 60_000));
        const erreur = `Trop de tentatives. Réessayez dans ${minutes} min.` + (verrous[2] === bloque
          ? ' Un appareil de confiance ou un code de secours reste accepté.' : '');
        return repondreJson(res, 429, { erreur }, { 'Retry-After': Math.ceil(bloque.reessayerMs / 1000) });
      }
      // On réserve la tentative de la source AVANT le calcul coûteux (sinon un afflux simultané passerait la limite) ;
      // une réussite la rend. Le compte et les codes de secours ne comptent que les échecs constatés.
      const verrouillage = verrouConnexion.echec(cle); if (!appareil && !secours) limiteurGlobal.echec('g');
      const ok = await surCalcul(res, () => auth.verifier(c?.motDePasse, c?.code2fa, c?.utilisateur));
      if (ok === undefined || res.writableEnded) {
        if (res.statusCode === 429) {
          noterConnexion('blocage', req, false, '', methode, repereConnu);
          compterEchec();
        }
        return;
      }
      if (ok) {
        verrouConnexion.reussite(cle);
        const nouvelle = auth.creerSession(decrireConnexion(req, { proxyFiable, autorises }), { motDePasseSaisi: true });
        noterConnexion('connexion', req, true, '', methode, repere);
        alerter('ok', req, methode);     // alerte de routine, selon Réglages > Notifications (inchangé)
        // Appareil ou navigateur inconnu depuis 30 jours : alerte immédiate détaillée, active par défaut (thème Sécurité).
        // Une panne du journal ne bloque jamais une connexion : appareil inconnu par prudence, l’alerte part quand même.
        let nouvelAppareil = true;
        try { nouvelAppareil = connexions ? connexions.memoriserAppareil(connexions.empreinteAppareil(repere)) : false; }
        catch { /* base verrouillée, disque plein ou illisible */ }
        if (nouvelAppareil) {
          try { supervision?.alerterSecurite('connexion-nouvel-appareil', detailConnexion(decrireConnexion(req, { proxyFiable, autorises }), methode)); }
          catch { /* l’alerte est une aide : elle ne bloque pas la connexion */ }
        }
        journal('[admin] connexion réussie');
        return repondreJson(res, 200, { ok: true, csrf: nouvelle.csrf }, { 'Set-Cookie': [
          cookieSession(auth.nomCookie, nouvelle.jeton, { maxAgeS: nouvelle.maxAgeS, secure: cookieSecurise }),
          cookieAppareil(appareil ?? undefined),                          // posé ou prolongé à chaque connexion réussie
          ...(repereConnu ? [] : [cookieRepere(repere)]),
        ] });
      }
      noterConnexion('refus', req, false, '', methode, repereConnu); alerter('refus', req, methode); compterEchec(); journal('[admin] connexion refusée');
      // Un verrou qui démarre (adresse ou compte) est une tentative limitée : journal inaltérable et alerte de sécurité.
      const verrouCompteDemarre = visant && verrouCompte.echec('compte').verrouille;
      if (verrouillage.verrouille || verrouCompteDemarre) {
        noterConnexion('blocage', req, false, verrouCompteDemarre ? 'Compte' : '', methode, repereConnu); alerter('blocage', req, methode);
        journal(verrouCompteDemarre ? '[admin] compte protégé temporairement après des échecs répartis' : '[admin] adresse limitée après des échecs');
      }
      await new Promise((r) => setTimeout(r, 400));        // ralentit les essais en rafale
      return repondreJson(res, 401, { erreur: 'Identifiants incorrects.' });          // même message quel que soit l'élément faux
    }
    return NON_TRAITEE;
  }

  async function apresBarriere({ req, res, chemin, s }) {
    const { noterConnexion, auth, cookieSecurise, modeLocalPermis } = app;
    if (chemin === '/admin/api/deconnexion' && req.method === 'POST') {
      if (s.jeton !== 'essai') noterConnexion('deconnexion', req, true);
      auth.fermer(s.jeton);
      const effacer = cookieEfface(auth.nomCookie, { secure: cookieSecurise });
      const cookies = modeLocalPermis(req, true) ? [effacer, 'nexus_visiteur_local=1; Path=/; HttpOnly; SameSite=Strict'] : effacer;
      return repondreJson(res, 200, { ok: true }, { 'Cache-Control': 'no-store', 'Set-Cookie': cookies });
    }
    return NON_TRAITEE;
  }
  return { avantBarriere, apresBarriere };
}
