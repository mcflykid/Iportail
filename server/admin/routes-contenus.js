// Contenus privés (#811) : widgets, recherche et médias avant la barrière ; lecture, actualités et activité après.
import { createHash } from 'node:crypto';
import { enTetesSecurite, repondreJson, repondreErreur } from '../securite.js';
import { dansRoutes } from '../prive/modules.js';
import { NON_TRAITEE } from '../routes-commun.js';

export function creerRoutesContenus(app) {

  async function avantBarriere({ req, res, chemin, parametres, ecriture, sessionReelle, s }) {
    const { modulesAccessibles, servirSourceWidget, sourcesWidgetsPrives, repondreRecherche, lireMediasPrives,
      signalerPanneWidget } = app;
    if (chemin === '/admin/api/prive/modules' && req.method === 'GET') {
      if (!s) return repondreErreur(res, 401);
      return repondreJson(res, 200, { modules: modulesAccessibles(sessionReelle) }, { 'Cache-Control': 'no-store' });
    }
    const widgetPrive = /^\/admin\/api\/prive\/widget\/([a-z]+)(?:\/([a-z0-9-]+))?$/.exec(chemin);
    const imageWidgetPrive = /^\/admin\/api\/prive\/widget-image\/([a-f0-9]{24})$/.exec(chemin);
    if (widgetPrive || imageWidgetPrive) {
      if (!sessionReelle) return repondreErreur(res, 401);
      if (ecriture) return repondreErreur(res, 405);
      if (widgetPrive) return servirSourceWidget(res, widgetPrive, {
        lire: (nom, arg) => sourcesWidgetsPrives.lire(nom, arg, { prive: true }),
      }, 'private, no-store');
      try {
        const image = await sourcesWidgetsPrives.image(imageWidgetPrive[1], { prive: true });
        if (!image) return repondreErreur(res, 404);
        enTetesSecurite(res, { cache: 'private, no-store' });
        res.writeHead(200, { 'Content-Type': image.type, 'Content-Length': image.octets.length });
        return res.end(req.method === 'HEAD' ? undefined : image.octets);
      } catch { return repondreErreur(res, 404); }
    }
    if (chemin === '/admin/api/prive/recherche') return !sessionReelle ? repondreErreur(res, 401) : ecriture ? repondreErreur(res, 405) : repondreRecherche(res, parametres.get('q'), { prive: true });
    const listeMedia = /^\/admin\/api\/prive\/medias\/(recents|livres)$/.exec(chemin);
    const imageMedia = /^\/admin\/api\/prive\/medias\/image\/([a-f0-9]{24})$/.exec(chemin);
    if (listeMedia || imageMedia) {
      if (!sessionReelle) return repondreErreur(res, 401);
      if (ecriture) return repondreErreur(res, 405);
      try {
        const lecteur = lireMediasPrives();
        if (listeMedia) return repondreJson(res, 200, await lecteur.lister(listeMedia[1]), { 'Cache-Control': 'private, no-store' });
        const image = await lecteur.image(imageMedia[1]);
        if (!image) return repondreErreur(res, 404);
        enTetesSecurite(res, { cache: 'private, no-store' });
        res.writeHead(200, { 'Content-Type': image.type, 'Content-Length': image.octets.length });
        return res.end(req.method === 'HEAD' ? undefined : image.octets);
      } catch {
        signalerPanneWidget(listeMedia ? '[medias] ' + listeMedia[1] + ' : indisponible' : '[medias] image : indisponible');
        return repondreErreur(res, listeMedia ? 503 : 404);
      }
    }
    return NON_TRAITEE;
  }

  async function apresBarriere({ req, res, chemin, parametres, sessionReelle, s }) {
    const { sources, sourcesWidgetsPrives, ouvrirActualites, privees, activite } = app;
    // Lecture Plex complète (avec utilisateur et appareil) : session obligatoire ; la route publique, elle, ne les renvoie jamais.
    if (chemin === '/admin/api/prive/lecture' && req.method === 'GET') {
      if (!s) return repondreErreur(res, 401);
      const cache = { 'Cache-Control': 'no-store' };
      try {
        if (!sessionReelle) return repondreJson(res, 200, await sources.lire('lecture'), cache);
        if (typeof sourcesWidgetsPrives?.lireLecturePrivee !== 'function') return repondreErreur(res, 404);
        return repondreJson(res, 200, await sourcesWidgetsPrives.lireLecturePrivee(), cache);
      } catch { return repondreErreur(res, 503); }
    }
    // Les états de lecture et les réglages restent derrière la session et le contrôle CSRF commun.
    const module = app.modules.get(app.proprietaireRoute(chemin));
    if (module?.servirApresBarriere && dansRoutes(module.routes, chemin)) {
      const lecture = req.method === 'GET' || req.method === 'HEAD';
      if (!sessionReelle && !(lecture && app.essaiLocal(req) && module.accepteLectureEssai?.(chemin))) return repondreErreur(res, 401);
      if (!lecture && req.headers.origin !== app.origineAdmin(req)) return repondreErreur(res, 403);
      const sessionId = createHash('sha256').update(s.jeton).digest('hex');
      return module.servirApresBarriere(req, res, { chemin, parametres, sessionId });
    }
    if (chemin === '/admin/api/prive/actualites' && req.method === 'GET') {
      try {
        const service = await ouvrirActualites();
        const donnees = service?.moteur.widget() ?? await privees.lire('actualites');
        return repondreJson(res, 200, donnees, { 'Cache-Control': 'no-store' });
      } catch { return repondreErreur(res, 503); }
    }
    if ((chemin === '/admin/api/prive/activite-tableaux' || chemin === '/admin/api/prive/journal-activite') && req.method === 'GET') {
      if (!activite) return repondreErreur(res, 503);
      try { return repondreJson(res, 200, chemin.endsWith('tableaux') ? await activite.lireTableaux() : await activite.lireJournal(), { 'Cache-Control': 'no-store' }); }
      catch { return repondreErreur(res, 503); }
    }
    return NON_TRAITEE;
  }
  return { avantBarriere, apresBarriere };
}
