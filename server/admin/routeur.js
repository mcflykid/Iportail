// Porte du routeur privé (#811) : l’ordre des contrôles se lit ici, en un seul endroit.
// La porte commune (server/routage.js) a déjà vérifié l’hôte d’administration, le relais autorisé et la méthode.
//  1. adresse cliente et clé de compteur (IPv6 regroupée par /64) ; une écriture est toute méthode autre que GET et HEAD ;
//  2. soumission d’installation avec cookie Secure : HTTPS puis origine exacte (403) ;
//  3. session lue (passive pour les lectures privées et /admin/api/etat) ;
//  4. verrouiller ou déverrouiller la session : POST seul, vraie session, origine exacte et X-CSRF ;
//  5. écriture du journal des connexions : toujours refusée et consignée ;
//  6. verrou 423 pour toute session verrouillée, sauf trois exceptions ;
//  7. origine de toute écriture : exacte pour les routes sensibles, même origine ailleurs (403) ;
//  8. AUTH_DESACTIVEE=1 hors boucle locale (403) ;
//  9. accès local sans mot de passe et liste des routes qui exigent une vraie session ;
// 10. familles servies avant la barrière, qui font leurs propres contrôles ;
// 11. barrière : 401 sans session, puis 403 si une écriture ne présente pas le jeton X-CSRF ;
// 12. familles privées, dans l’ordre d’origine ; null si aucune route ne répond (404).
import { idMaintenance } from '../supervision/routes-maintenance.js';
import { repondreJson, repondreErreur, egalSansFuite, ipClient, cleAdresse } from '../securite.js';
import { creerRoutesSecurite } from './routes-securite.js';
import { creerRoutesAcces } from './routes-acces.js';
import { creerRoutesMaison } from './routes-maison.js';
import { creerRoutesSupervision } from './routes-supervision.js';
import { creerRoutesConnexion } from './routes-connexion.js';
import { creerRoutesContenus } from './routes-contenus.js';
import { creerRoutesFichiers } from './routes-fichiers.js';
import { creerRoutesServices } from './routes-services.js';
import { NON_TRAITEE } from '../routes-commun.js';

export function creerRouteurAdmin(app) {
  const { proxyFiable, autorises, cookieSecurise, installationSurHttps, origineAdmin, auth, refuserSessionVerrouillee,
    transportsSession, connexions, noterConnexion, journal, memeOrigine, sansAuth, connexionLocale, accesLocalSansMotDePasse,
    essaiLocal, suivreReponsePrivee } = app;
  // Familles de routes, appelées par la porte dans l’ordre du fichier d’origine.
  const routesSecurite = creerRoutesSecurite(app);
  const routesAcces = creerRoutesAcces(app);
  const routesMaison = creerRoutesMaison(app);
  const routesSupervision = creerRoutesSupervision(app);
  const routesConnexion = creerRoutesConnexion(app);
  const routesContenus = creerRoutesContenus(app);
  const routesFichiers = creerRoutesFichiers(app);
  const routesServices = creerRoutesServices(app);
  async function apiAdmin(req, res, chemin, parametres) {
    const ipComplete = ipClient(req, { proxyFiable, autorises });        // pour le journal et les alertes
    const ip = cleAdresse(ipComplete);                                    // pour les compteurs : IPv6 regroupée par /64
    const ecriture = req.method !== 'GET' && req.method !== 'HEAD';
    const soumissionInstallation = req.method === 'POST'
      && ['/admin/api/installer', '/admin/api/installer/confirmer'].includes(chemin);
    if (soumissionInstallation && cookieSecurise) {
      if (!installationSurHttps(req)) return repondreJson(res, 403, {
        erreur: 'HTTPS requis. Ouvrez /admin/ à l’adresse HTTPS de votre installation.',
      }, { 'Cache-Control': 'no-store' });
      if (req.headers.origin !== origineAdmin(req)) return repondreErreur(res, 403);
    }
    const apiPrivee = chemin.startsWith('/admin/api/prive/');
    const changementVerrou = /^\/admin\/api\/prive\/securite\/(verrouiller|deverrouiller)$/.exec(chemin)?.[1];
    const sessionReelle = auth.session(req, {
      passif: Boolean(changementVerrou) || (req.method === 'GET' && (apiPrivee || chemin === '/admin/api/etat')),
    });
    if (changementVerrou) {
      if (req.method !== 'POST') {
        if (sessionReelle?.verrouillee) return refuserSessionVerrouillee(res);
        res.setHeader('Allow', 'POST');
        return repondreErreur(res, 405);
      }
      if (!sessionReelle) return repondreErreur(res, 401);
      if (req.headers.origin !== origineAdmin(req) || !egalSansFuite(req.headers['x-csrf'] || '', sessionReelle.csrf))
        return repondreErreur(res, 403);
      const verrouillee = changementVerrou === 'verrouiller';
      const transports = verrouillee ? transportsSession(sessionReelle.id) : null;
      if (transports?.has(req.socket)) {
        // Le même transport ne peut pas couper la réponse privée antérieure
        // et confirmer le verrou. Le client peut recommencer sur une connexion neuve.
        req.socket.destroy();
        return;
      }
      const statut = auth.modifierVerrouSession(sessionReelle.jeton, verrouillee);
      if (statut !== 200) return repondreErreur(res, statut);
      for (const transport of transports ?? []) transport.destroy();
      return repondreJson(res, 200, { verrouillee }, { 'Cache-Control': 'no-store' });
    }
    // Le journal des connexions ne se modifie jamais par l’API : la tentative est refusée et consignée, session ou non,
    // avant même les contrôles d’origine. Le budget horaire du journal borne les rafales.
    if (ecriture && /^\/admin\/api\/prive\/journal-connexions(?:\/|$)/.test(chemin)) {
      if (!connexions) return repondreErreur(res, 404);
      noterConnexion('effacement', req, Boolean(sessionReelle));
      journal('[admin] tentative de modification du journal des connexions refusée');
      if (sessionReelle?.verrouillee) return refuserSessionVerrouillee(res);
      return repondreJson(res, 403, { erreur: 'Le journal des connexions ne peut pas être modifié.' }, { 'Cache-Control': 'no-store' });
    }
    const exceptionVerrou = (req.method === 'GET' && (chemin === '/admin/api/etat' || chemin === '/admin/api/prive/notifications/non-lues'))
      || (req.method === 'POST' && chemin === '/admin/api/deconnexion');
    if (!exceptionVerrou && sessionReelle?.verrouillee) return refuserSessionVerrouillee(res);
    const sousRouteActualites = chemin.startsWith('/admin/api/prive/actualites/') && chemin.slice('/admin/api/prive/actualites/'.length);
    const actualitesSensible = sousRouteActualites && /^(?:vues|import-opml)(?:\/|$)/.test(sousRouteActualites);
    const actionCoffre = /^\/admin\/api\/prive\/coffre\/(exporter|apercu|importer)$/.exec(chemin)?.[1];
    const routeHomekit = /^\/admin\/api\/prive\/maison\/homekit(?:\/([a-z][a-z0-9_]{0,23})(?:\/(appairer|revoquer))?)?$/.exec(chemin);
    const routeDecouverte = /^\/admin\/api\/prive\/decouverte-conteneurs(?:\/(accepter|refuser|reinitialiser))?$/.exec(chemin);
    const appairage = /^\/admin\/api\/prive\/(?:(?:freebox|xbox)\/autoriser|hue\/appairer)$/.test(chemin);
    const routeCatalogue = /^\/admin\/api\/prive\/catalogue-apps(?:\/|$)/.test(chemin);
    // Sans session, le filtre d’origine commun reste applicable avant le refus 401 du catalogue.
    if (ecriture && ((routeCatalogue && sessionReelle) || actualitesSensible || actionCoffre || routeHomekit || appairage || idMaintenance(chemin) || routeDecouverte
      ? req.headers.origin !== origineAdmin(req) : !memeOrigine(req))) return repondreErreur(res, 403);
    if (sansAuth && !connexionLocale(req)) return repondreErreur(res, 403);
    const ouvert = accesLocalSansMotDePasse(req, ecriture);
    const lireAppleTv = chemin === '/admin/api/prive/service/appletv';
    const telecommande = chemin === '/admin/api/prive/telecommande';
    const suggestionsDocker = chemin === '/admin/api/prive/suggestions-docker';
    const sessionObligatoire = routeCatalogue || suggestionsDocker || routeDecouverte || actualitesSensible || ['/admin/api/prive/journal-connexions', '/admin/api/prive/appareils-detectes', '/admin/api/prive/supervision/capteurs'].includes(chemin) || telecommande || lireAppleTv || /^\/admin\/api\/prive\/(?:camera|maison\/homekit|recherche|reseau|(?:freebox|xbox)\/autoriser|hue\/appairer|freebox\/(?:details|droits|wifi)|maison\/activite|echeances|services-supervises|smart|securite|notifications\/(?:centre|discord|non-lues))(?:\/|$)/.test(chemin)
      || (/^\/admin\/api\/prive\/actualites(?:\/|$)/.test(chemin) && !essaiLocal(req));
    const s = sessionReelle || (ouvert && !sessionObligatoire ? { jeton: 'essai', csrf: 'essai' } : null);
    if (!exceptionVerrou && sessionReelle) suivreReponsePrivee(req, res, sessionReelle);
    // Contexte calculé par la porte, remis tel quel aux familles de routes (aucune ne recalcule un contrôle).
    const contexte = { req, res, chemin, parametres, ipComplete, ip, ecriture, sessionReelle, s, ouvert, actionCoffre, routeHomekit, routeDecouverte, lireAppleTv, telecommande, suggestionsDocker };
    let reponse;
    if ((reponse = await routesConnexion.avantBarriere(contexte)) !== NON_TRAITEE) return reponse;

    if ((reponse = await routesContenus.avantBarriere(contexte)) !== NON_TRAITEE) return reponse;

    if ((reponse = await routesSupervision.avantBarriere(contexte)) !== NON_TRAITEE) return reponse;
    // Tout ce qui suit exige une session ; les écritures exigent en plus le jeton anti-CSRF.
    if (!s) return repondreErreur(res, 401);
    if (ecriture && !egalSansFuite(req.headers['x-csrf'] || '', s.csrf)) return repondreErreur(res, 403);

    if ((reponse = await routesSecurite.apresBarriere(contexte)) !== NON_TRAITEE) return reponse;

    if ((reponse = await routesAcces.apresBarriere(contexte)) !== NON_TRAITEE) return reponse;

    if ((reponse = await routesMaison.apresBarriere(contexte)) !== NON_TRAITEE) return reponse;

    if ((reponse = await routesSupervision.apresBarriere(contexte)) !== NON_TRAITEE) return reponse;

    if ((reponse = await routesConnexion.apresBarriere(contexte)) !== NON_TRAITEE) return reponse;
    if ((reponse = await routesContenus.apresBarriere(contexte)) !== NON_TRAITEE) return reponse;
    if ((reponse = await routesFichiers.apresBarriere(contexte)) !== NON_TRAITEE) return reponse;
    if ((reponse = await routesServices.apresBarriere(contexte)) !== NON_TRAITEE) return reponse;
    return null;
  }
  return { apiAdmin };
}
