// Porte commune des deux écoutes (#811) : hôtes et relais d’administration, ressources et routeur des apps,
// pages d’administration, fichiers statiques, puis API privée (server/admin/routeur.js) ou publique.
import { dansRoutes } from './prive/modules.js';
import { cheminsDonnees } from './chemins-donnees.js';
import { avecReleves } from './releve.js';
import { NOM_ICONE_BOUTIQUE } from './catalogue/validation.js';
import { createHash } from 'node:crypto';
import { CSP, enTetesSecurite, repondreErreur, egalSansFuite, ipClient, cleAdresse, bornerReceptionCorps } from './securite.js';
import { creerStatique } from './statique.js';
import { iconeRemplacee } from '../web/public/icones-apps.js';
import { projectionPublique } from './disposition.js';

const ROBOTS = 'User-agent: *\nDisallow: /\nContent-Signal: search=no, ai-input=no, ai-train=no\n';

export function creerRoutage(app) {
  const { hotesAdmin, diagnostic, relaisAdminRequis, boucleLocale, relaisAdmin, proprietaireRoute, modules, auth,
    accesLocalSansMotDePasse, proxyFiable, autorises, refuserSessionVerrouillee, origineAdmin, suivreReponsePrivee,
    calendrierPortail, partages, noterVisite, apiAdmin, servirAdminWeb, cookieSecurise, installationSurHttps, essaiLocal,
    sansAuth, servirWeb, pageAncienLien, versionWeb, stockage, role, dossierDonnees, chemins, servirFonds, iconesLivrees,
    servirAssets, apiPublique } = app;
  // Le lecteur du direct construit une URL MSE locale dans ces seuls documents.
  const cspCamera = { csp: CSP.replace("media-src 'self'", "media-src 'self' blob:") };
  const cspAccueilEditeur = { csp: cspCamera.csp + "; frame-src 'self'" };
  // ---------- Routage commun ----------
  function gestionnaire(admin, depotsLongs) {
    // Chaque requête a son propre relevé des sources servies (âge, échec), lu par `repondreJson`.
    return (req, res) => avecReleves(() => traiter(req, res));
    async function traiter(req, res) {
      const reception = depotsLongs ? bornerReceptionCorps(req, res) : undefined;
      try {
        if (admin && hotesAdmin.length && !hotesAdmin.includes((req.headers.host || '').toLowerCase())) {
          diagnostic.evenement('proxy_requete_refusee');
          return repondreErreur(res, 403);
        }
        if (admin && relaisAdminRequis) {
          const pair = String(req.socket.remoteAddress || '').toLowerCase().replace(/^::ffff:/, '');
          const sondeLocale = req.method === 'GET' && req.url === '/health' && boucleLocale(pair);
          if (!sondeLocale && !relaisAdmin.has(pair)) {
            diagnostic.evenement('proxy_requete_refusee');
            return repondreErreur(res, 403);
          }
        }
        // Une cible HTTP invalide reçoit une erreur client bornée.
        let url;
        try { url = new URL(req.url, 'http://x'); }
        catch { return repondreErreur(res, 400); }
        const chemin = url.pathname;
        const proprietaire = proprietaireRoute(chemin);
        if (proprietaire && !modules.has(proprietaire)) return repondreErreur(res, 404);
        // Fichiers d’interface d’une app : portail/<fichier> et ses widgets, portail/widgets/<fichier> (seul sous-dossier servi).
        const ressource = /^\/app\/modules\/([a-z][a-z0-9-]*)\/(.+)$/.exec(chemin);
        if (ressource) {
          const [, id, nom] = ressource;
          const module = modules.get(id);
          if (!module?.servirInterface || !['HEAD', 'GET'].includes(req.method)) return repondreErreur(res, 404);
          if (!/^(?:widgets\/)?[a-zA-Z0-9_-][a-zA-Z0-9_.-]*\.(?:js|css)$/.test(nom) && !module.ressources?.includes(nom)) return repondreErreur(res, 404);
          if (module.portee === 'privee' && !admin) return repondreErreur(res, 404);
          if (module.portee === 'privee' && !auth.session(req, { passif: true }) && (module.sessionReelle || !accesLocalSansMotDePasse(req))) return repondreErreur(res, 401);
          return module.servirInterface(req, res, nom, module.cacheInterface === 'no-store'
            ? { cacheReponse: 'private, no-store' } : undefined);
        }
        if (admin) {
          // Voie publique d’un module (écoute Musique, #704) : sans session, lecture seule, seulement en rôle unique ou
          // privé. L’écoute publique séparée (rôle public) ne charge aucun module.mjs et ne passe jamais ici.
          const candidat = modules.get(proprietaire);
          const module = dansRoutes(candidat?.routes, chemin) ? candidat : null;
          if (module?.portee === 'publique' && chemin.startsWith('/api/') && module.acceptePublic?.(chemin)) {
            enTetesSecurite(res);
            if (!['HEAD', 'GET'].includes(req.method)) { res.setHeader('Allow', 'GET, HEAD'); return repondreErreur(res, 405); }
            return await module.servirPublic(req, res, url, { adresse: cleAdresse(ipClient(req, { proxyFiable, autorises })) });
          }
          if (module?.accepte?.(chemin, req.method)) {
            enTetesSecurite(res);
            const session = auth.session(req, { passif: true });
            if (!session) return repondreErreur(res, 401);
            if (session.verrouillee) return refuserSessionVerrouillee(res);
            if (!['HEAD', 'GET'].includes(req.method)) {
              const origine = origineAdmin(req);
              if (!['POST', 'DELETE', 'PUT', 'PATCH'].includes(req.method) || req.headers.origin !== origine) return repondreErreur(res, 403);
              if (!egalSansFuite(req.headers['x-csrf'] || '', session.csrf)) return repondreErreur(res, 403);
            }
            suivreReponsePrivee(req, res, session);
            return await module.servir(req, res, url, {
              sessionId: createHash('sha256').update(session.jeton).digest('hex'),
              ...(module === modules.get('atelier3d') && { prolongerReception: reception, calendrierPortail }),
            });
          }
        }
        const estAdmin = admin && (chemin === '/admin' || chemin.startsWith('/admin/'));
        const ecritureAdmin = estAdmin && chemin.startsWith('/admin/api/');
        if (!['GET', 'HEAD'].includes(req.method) && !ecritureAdmin) { res.setHeader('Allow', 'GET, HEAD'); return repondreErreur(res, 405); }

        // Compter aussi une arrivée directe sur une autre adresse, sans conserver son chemin ni ses paramètres.
        const documentNavigue = req.headers['sec-fetch-dest'] === 'document' ||
          (!req.headers['sec-fetch-dest'] && /\btext\/html\b/i.test(req.headers.accept || ''));
        const accueilPartage = /^\/partage\/[A-Za-z0-9_-]{22}$/.test(chemin) && partages;
        if (documentNavigue && chemin !== '/' && !accueilPartage && !(estAdmin && ['/admin', '/admin/'].includes(chemin))) {
          noterVisite(req, 'Autre page', admin);
        }
        if (estAdmin) {
          enTetesSecurite(res);
          if (chemin === '/admin') { res.writeHead(308, { Location: '/admin/' }); return res.end(); }
          if (chemin.startsWith('/admin/api/')) { const r = await apiAdmin(req, res, chemin, url.searchParams); return r === null ? repondreErreur(res, 404) : undefined; }
          const session = auth.session(req, { passif: true });
          const ouvert = accesLocalSansMotDePasse(req);
          const installation = !session && !ouvert && !auth.configure();
          if (chemin === '/admin/') {
            if (installation || session || ouvert) noterVisite(req, 'Administration', admin);
            if (installation) return servirAdminWeb(req, res,
              cookieSecurise && !installationSurHttps(req) ? 'installation-https.html' : 'installation.html');
            if (session || ouvert) return servirAdminWeb(req, res, 'index.html', session ? cspAccueilEditeur : cspCamera);
            res.writeHead(303, { Location: '/' });
            return res.end();
          }
          if (chemin.startsWith('/admin/app/')) {
            const relatif = chemin.slice('/admin/app/'.length);
            let nom;
            try { nom = decodeURIComponent(relatif).split('/').filter(Boolean).join('/'); }
            catch { return repondreErreur(res, 400); }
            // Le statique décode aussi les URL et accepte les séparateurs répétés.
            if (/^atelier\.(html|js|css)$/i.test(nom)) {
              if (!essaiLocal(req)) return repondreErreur(res, 404);
              if ((!sansAuth || !ouvert) && !session) return repondreErreur(res, 401);
              return servirAdminWeb(req, res, nom, nom === 'atelier.html' ? cspCamera : undefined);
            }
            if (installation && ['installation.js', 'admin.css'].includes(nom)) return servirAdminWeb(req, res, relatif);
            if (!session && !ouvert) return repondreErreur(res, 401);
            return servirAdminWeb(req, res, relatif);
          }
          return repondreErreur(res, 404);
        }

        enTetesSecurite(res);
        if (chemin === '/robots.txt') { res.writeHead(200, { 'Content-Type': 'text/plain; charset=utf-8' }); return res.end(req.method === 'HEAD' ? undefined : ROBOTS); }
        if (chemin === '/') {
          noterVisite(req, 'Accueil', admin);
          return servirWeb(req, res, 'index.html', { ...(admin && cspAccueilEditeur), cacheReponse: 'private, no-store' });
        }
        if (chemin === '/manifest.webmanifest') return servirWeb(req, res, 'manifest.webmanifest');   // « Ajouter à l'écran d'accueil » : nom, plein écran, icône
        if (accueilPartage) {
          noterVisite(req, 'Partage', admin);
          return servirWeb(req, res, 'partage.html', { cacheReponse: 'private, no-store' });
        }
        // Ancien chemin de FileBrowser (« /share/<identifiant> ») : message clair, code 410, l'identifiant n'est ni lu, ni affiché, ni transmis.
        if (/^\/share(\/|$)/.test(chemin) && partages) {
          res.writeHead(410, { 'Content-Type': 'text/html; charset=utf-8', 'Content-Length': pageAncienLien.length });
          return res.end(req.method === 'HEAD' ? undefined : pageAncienLien);
        }
        if (chemin.startsWith('/app/')) {
          // Seules les adresses exactes des scripts et styles du socle portent cette empreinte.
          const versionne = url.search === '?v=' + versionWeb && /\.(?:js|css)$/.test(chemin);
          return servirWeb(req, res, chemin.slice('/app/'.length),
            versionne ? { cacheReponse: 'public, max-age=86400, immutable' } : undefined);
        }
        if (chemin.startsWith('/icones-boutique/')) {
          const nom = chemin.slice('/icones-boutique/'.length);
          if (!NOM_ICONE_BOUTIQUE.test(nom)) return repondreErreur(res, 404);
          const publiee = Object.values(projectionPublique(stockage.lire()).apps).some((a) => a.icone === chemin);
          if (!publiee) {
            const session = admin && auth && auth.session(req, { passif: true });
            if (session?.verrouillee) return refuserSessionVerrouillee(res);
            if (!session && !(admin && accesLocalSansMotDePasse(req))) return repondreErreur(res, 404);
            if (session) suivreReponsePrivee(req, res, session);
          }
          let servir;
          try { servir = creerStatique(role === 'public' ? cheminsDonnees(dossierDonnees).iconesBoutique : chemins.iconesBoutique, { cache: 'private, no-store' }); }
          catch { return repondreErreur(res, 404); }
          return servir(req, res, nom);
        }
        if (chemin.startsWith('/fonds/')) return servirFonds(req, res, chemin.slice('/fonds/'.length));
        if (chemin.startsWith('/assets/')) {
          const fichier = iconeRemplacee(chemin);   // logo retiré : un ancien raccourci reçoit le dessin générique
          const empreinte = iconesLivrees.empreinte(fichier);
          const cacheReponse = url.search === '?v=' + empreinte ? 'public, max-age=31536000, immutable' : 'no-cache';
          return servirAssets(req, res, fichier.slice('/assets/'.length),
            empreinte ? { cacheReponse, etagContenu: empreinte } : undefined);
        }
        const r = await apiPublique(req, res, chemin, url.searchParams);
        if (r === null) return repondreErreur(res, 404);
      } catch (e) {
        if (res.destroyed) return;
        if (res.headersSent) return res.destroy();
        const statut = e && Number.isInteger(e.statut) ? e.statut : 500;
        if (statut === 500) diagnostic.evenement('requete_echec');
        repondreErreur(res, statut);
      }
    }
  }
  return { gestionnaire };
}
