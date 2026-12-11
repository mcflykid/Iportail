import { creerContributionsModules } from '../contributions-modules.js';
// Routes privées du catalogue des apps, des accès aux services, du coffre et de la disposition (#811).
import { interfacesDesModules, widgetsDesModules } from '../prive/modules.js';
import { reductionsAlertesSecurite } from '../prive/alertes-securite.js';
import { texteReductions } from '../supervision/centre-notifications.js';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';
import { readdirSync } from 'node:fs';
import { repondreJson, repondreErreur, lireJson } from '../securite.js';
import { NON_TRAITEE } from '../routes-commun.js';

const RACINE = join(dirname(fileURLToPath(import.meta.url)), '..', '..');

export function creerRoutesAcces(app) {
  let requeteCoffreEnCours = false;

  async function apresBarriere({ req, res, chemin, ipComplete, ip, sessionReelle, actionCoffre }) {
    const { catalogueApps, auth, acces, modules, coffrePortable, sansAuth, limiteurConnexion, portabiliteCoffre, surCalcul,
      diagnostic, sessionDeverrouillee, cameras, ACCES, journal, origineAdmin, stockage, boutique, avecAppsServices,
      sansAppStore, iconesPortail, modulesAccessibles, manifestes, supervision, noterConnexion } = app;
    // Catalogue des apps : lecture et opérations réservées à une vraie session administrateur (jamais l’accès local sans mot de passe).
    const routeCatalogue = /^\/admin\/api\/prive\/catalogue-apps(?:\/([a-z][a-z0-9-]*)\/(installer|activer|desactiver|desinstaller|supprimer-donnees|taille-donnees))?$/.exec(chemin);
    if (routeCatalogue) {
      const cache = { 'Cache-Control': 'no-store' };
      if (!catalogueApps) return repondreErreur(res, 404);
      if (!sessionReelle) return repondreErreur(res, 401);
      const [, idApp, operation] = routeCatalogue;
      if (!idApp) {
        if (req.method !== 'GET') { res.setHeader('Allow', 'GET'); return repondreErreur(res, 405); }
        return repondreJson(res, 200, await catalogueApps.lister(true), cache);
      }
      if (operation === 'taille-donnees') {
        if (req.method !== 'GET') { res.setHeader('Allow', 'GET'); return repondreErreur(res, 405); }
        return repondreJson(res, 200, { octets: await catalogueApps.tailleDonnees(idApp) }, cache);
      }
      if (req.method !== 'POST') { res.setHeader('Allow', 'POST'); return repondreErreur(res, 405); }
      if (operation === 'supprimer-donnees') {
        let corps;
        try { corps = await lireJson(req, 256); } catch { return repondreErreur(res, 400); }
        if (corps?.confirmer !== true || Object.keys(corps).length !== 1) return repondreErreur(res, 400);
        if (!auth.session(req, { passif: true })) return repondreErreur(res, 401);
      }
      const resultat = await catalogueApps[operation](idApp);
      if (!resultat.ok) return repondreJson(res, resultat.statut, { ok: false, code: resultat.code, erreur: resultat.erreur,
        ...(resultat.dependances ? { dependances: resultat.dependances } : {}), ...(resultat.dependants ? { dependants: resultat.dependants } : {}) }, cache);
      return repondreJson(res, 200, resultat, cache);
    }
    // Accès aux services (adresse + clé) : l'interface écrit, elle ne relit jamais une clé (seulement son état).
    if (chemin === '/admin/api/prive/acces' && req.method === 'GET') {
      if (!acces) return repondreErreur(res, 404);
      const services = acces.etat();
      if (!sessionReelle) {
        services.freebox = services.freebox.filter(c => !c.cablage);
        delete services.cloudflared;
      }
      if (!sessionReelle || !modules.has('airvpn')) delete services.airvpn;
      return repondreJson(res, 200, { services }, { 'Cache-Control': 'no-store' });
    }
    if (actionCoffre && req.method === 'POST') {
      if (!coffrePortable || sansAuth || !auth.configure()) return repondreErreur(res, 404);
      if (!sessionReelle) return repondreErreur(res, 401);
      const cleLimite = 'r:' + ip;
      if (!limiteurConnexion.verifier(cleLimite).ok) return repondreErreur(res, 429);
      const entetes = { 'Cache-Control': 'no-store' };
      if (requeteCoffreEnCours) return repondreErreur(res, 429);
      requeteCoffreEnCours = true;
      try {
        const c = await lireJson(req, actionCoffre === 'exporter' ? 4096 : portabiliteCoffre.LIMITE_REQUETE_COFFRE);
        const ok = await auth.confirmer(sessionReelle.jeton, c?.motDePasse, { fenetre: false, calculer: (f) => surCalcul(res, f) }); // à chaque fois (#869)
        if (ok === undefined || res.writableEnded) return;
        if (!ok) {
          limiteurConnexion.echec(cleLimite);
          diagnostic.evenement('coffre_operation_refusee');
          return repondreJson(res, 400, { erreur: 'Mot de passe incorrect.' }, entetes);
        }
        try {
          if (actionCoffre === 'exporter') {
            const resultat = await coffrePortable.exporter(c.phrase);
            diagnostic.evenement('coffre_export_termine');
            return repondreJson(res, 200, resultat, entetes);
          }
          const secret = sessionReelle.jeton;
          if (actionCoffre === 'apercu') {
            diagnostic.evenement('coffre_verification');
            const plan = await coffrePortable.apercu(c.archive, c.phrase, secret);
            diagnostic.evenement(plan.conflits?.length ? 'coffre_conflit' : 'coffre_verification_terminee');
            return repondreJson(res, 200, plan, entetes);
          }
          diagnostic.evenement('coffre_application');
          const { ajouts, identiques } = await coffrePortable.importer(c.archive, c.phrase, c.empreinte, secret,
            () => sessionDeverrouillee(req), c.originesApprouvees);
          await cameras.reprendreApresImport(ajouts);
          diagnostic.evenement('coffre_import_applique');
          return repondreJson(res, 200, { ajouts: ajouts.length, identiques: identiques.length }, entetes);
        } catch (e) {
          diagnostic.evenement('coffre_operation_refusee');
          return repondreJson(res, e.statutCoffre || 503, { erreur: e.statutCoffre ? e.message : 'Opération du coffre impossible.' }, entetes);
        }
      } finally { requeteCoffreEnCours = false; }
    }
    // Afficher une clé de service exige une session authentifiée et son jeton CSRF.
    // Le journal conserve le nom du service, sans la valeur de la clé.
    const revelerAcces = /^\/admin\/api\/prive\/acces\/([a-z]+)\/reveler$/.exec(chemin);
    if (revelerAcces && req.method === 'POST') {
      if (!sessionReelle) return repondreErreur(res, 401);
      if (!acces || !Object.hasOwn(ACCES, revelerAcces[1])) return repondreErreur(res, 404);
      if (revelerAcces[1] === 'airvpn' && !modules.has('airvpn')) return repondreErreur(res, 404);
      const valeurs = Object.fromEntries(ACCES[revelerAcces[1]].filter((d) => d.secret && d.revelable !== false)
        .map((d) => [d.id, acces.reveler(revelerAcces[1], d.id)]).filter(([, v]) => v));
      if (Object.keys(valeurs).length) journal('[admin] clés du service « ' + revelerAcces[1] + ' » affichées depuis ' + ipComplete);
      return repondreJson(res, 200, { valeurs }, { 'Cache-Control': 'no-store' });
    }
    const accesService = /^\/admin\/api\/prive\/acces\/([a-z]+)$/.exec(chemin);
    if (accesService && req.method === 'POST') {
      if (!acces) return repondreErreur(res, 404);
      if (accesService[1] === 'cloudflared') {
        if (!sessionReelle) return repondreErreur(res, 401);
        if (req.headers.origin !== origineAdmin(req)) return repondreErreur(res, 403);
      }
      if (accesService[1] === 'airvpn') {
        if (!modules.has('airvpn')) return repondreErreur(res, 404);
        if (!sessionReelle) return repondreErreur(res, 401);
      }
      const lim = limiteurConnexion.verifier('k:' + ip);
      if (!lim.ok) return repondreErreur(res, 429);
      const c = await lireJson(req, accesService[1] === 'xbox' ? 20 * 1024 : 8192);
      // Modifier ou effacer une CLÉ redemande le mot de passe (26/11/2026, fenêtre de 15 min #869) ; sinon la session suffit.
      const secrets = new Set((ACCES[accesService[1]] ?? []).filter((d) => d.secret).map((d) => d.id));
      const touches = [...Object.keys(c?.champs && typeof c.champs === 'object' ? c.champs : {}), ...(Array.isArray(c?.supprimer) ? c.supprimer : [])];
      if (!sessionReelle && accesService[1] === 'freebox' && ACCES.freebox.some(d => d.cablage && touches.includes(d.id))) {
        return repondreErreur(res, 401);
      }
      if (!sansAuth && auth.configure() && touches.some((id) => secrets.has(id))) {
        const ok = await auth.confirmer(sessionReelle?.jeton, c?.motDePasse, { calculer: (f) => surCalcul(res, f) });
        if (ok === undefined || res.writableEnded) return;
        if (!ok) { limiteurConnexion.echec('k:' + ip); return repondreJson(res, 400, { erreur: 'Mot de passe administrateur incorrect.', motDePasseRequis: true }); }
      }
      try {
        const champs = acces.ecrire(accesService[1], c?.champs && typeof c.champs === 'object' && !Array.isArray(c.champs) ? c.champs : {}, c?.supprimer);
        journal('[admin] accès au service « ' + accesService[1] + ' » mis à jour');   // jamais de valeur dans le journal
        return repondreJson(res, 200, { ok: true, champs: sessionReelle ? champs : champs.filter(c => !c.cablage) }, { 'Cache-Control': 'no-store' });
      } catch (e) {
        limiteurConnexion.echec('k:' + ip);                    // seules les demandes refusées comptent (5 par quart d'heure)
        return repondreJson(res, e.statut === 404 ? 404 : 400, { erreur: e.statut ? e.message : 'Valeur invalide.' });
      }
    }
    if (chemin === '/admin/api/ressources' && req.method === 'GET') {
      const lister = (sous, ext) => readdirSync(join(RACINE, 'assets', sous)).filter((f) => ext.test(f) && !f.startsWith('.')).sort();
      return repondreJson(res, 200, { icones: lister('icons', /\.(svg|png|webp)$/i), fonds: lister('fond', /\.(webp|jpg|png|svg)$/i) }, { 'Cache-Control': 'no-store' });
    }
    if (chemin === '/admin/api/disposition' && req.method === 'GET') {
      const disposition = stockage.lire();
      const etats = acces?.etat() ?? {};
      const servicesImportes = new Set(Object.values(disposition.widgets)
        .filter(w => w.type === 'prive-catalogue').map(w => w.config?.service).filter(Boolean));
      for (const id of servicesImportes) if (!Object.hasOwn(etats, id) && boutique) {
        try { etats[id] = (await boutique.fiche(id)).acces ?? []; }
        catch { /* Un service retiré du catalogue ne bloque pas la bibliothèque. */ }
      }
      const actifs = modulesAccessibles(sessionReelle);
      return repondreJson(res, 200, {
        ...avecAppsServices(sansAppStore(disposition, sessionReelle), etats, id => iconesPortail.get(id) ?? '/assets/icons/portail.png'),
        modulesActifs: actifs,
        contributionsModules: creerContributionsModules(manifestes, actifs, { role: sessionReelle ? 'prive' : 'public' }),
        interfacesModules: interfacesDesModules(manifestes, actifs),
        // La session administrateur peut réactiver une app installée depuis Réglages.
        widgetsModules: widgetsDesModules(manifestes, sessionReelle ? [...manifestes.keys()] : actifs),
        ...(sessionReelle && { extensionsModules: Object.fromEntries([...modules].filter(([, m]) => m.interfacePrivee)
          .map(([id, m]) => [id, m.interfacePrivee])) }),
      }, { 'Cache-Control': 'no-store' });
    }
    if (chemin === '/admin/api/disposition' && req.method === 'PUT') {
      // Réduire les alertes de sécurité est un événement de sécurité : il entre au journal et l’alerte part par
      // les canaux ENCORE en vigueur, avant l’enregistrement, pour qu’un intrus ne coupe pas les alertes en silence.
      const r = stockage.ecrire(await lireJson(req, 256 * 1024), { avantEcriture(avant, apres) {
        const reductions = reductionsAlertesSecurite(avant.reglages, apres.reglages);
        if (!reductions.length) return;
        supervision?.alerterSecurite('alertes-reduites', reductions.join(','));
        // Qui a agi : vraie session (compte) ou mode local sans mot de passe (méthode « local »).
        noterConnexion('reglage', req, Boolean(sessionReelle), 'Alertes de sécurité réduites : ' + texteReductions(reductions), sessionReelle ? '' : 'local');
        journal('[admin] alertes de sécurité réduites');
      } });
      if (r.ok) { journal('[admin] disposition enregistrée (rev ' + r.disposition.rev + ')'); return repondreJson(res, 200, sansAppStore(r.disposition, sessionReelle)); }
      return repondreJson(res, r.conflit ? 409 : 400, { erreur: r.erreurs[0], details: r.erreurs.slice(0, 20) });
    }
    return NON_TRAITEE;
  }
  return { apresBarriere };
}
