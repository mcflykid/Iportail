// API publique en lecture seule : partages, santé, disposition publique, vitrine, météo, actualités, médias (#811).
import { signalLectureModule } from '../prive/lectures-modules.js';
import { CADENCES } from '../../web/public/cadences-sources.js';
import { enTetesSecurite, repondreJson, repondreErreur } from '../securite.js';
import donneesDefaut from '../../data/disposition.defaut.json' with { type: 'json' };
import { DATE_MENTIONS } from '../mentions.js';
import { creerCacheVitrine, presenterVitrine, projeterWidgetPublic, trouverWidgetVitrine } from '../vitrine.js';

const typesImages = new Set(['image/png', 'image/jpeg', 'image/webp', 'image/x-icon', 'image/vnd.microsoft.icon']);
export function creerApiPublique(app) {
  const { supervision, privees, lireMachines, suiviServices, boutique, ouvrirActualites, activite, servirPartage,
    connexionDirecteLocale, roleDemande, applicationsPubliques, repondreRecherche, dispositionPublique, stockage, role,
    lireMentions, licencePolices, modules, visiteur, signalerPanneWidget, servirSourceWidget } = app;
  // ---------- API publique (lecture seule) ----------
  const cacheVitrine = creerCacheVitrine({ delai: CADENCES.vitrine });
  async function lireDonneesVitrine(widget) {
    const c = widget.config ?? {};
    const type = widget.type;
    if (type.startsWith('prive-stats-')) return supervision.lire(type.slice(12), c.fenetre ?? '24h');
    if (type === 'prive-appareil' && c.variante && ['freebox', 'synology'].includes(c.appareil)) return privees.lire('serveur', c.appareil);
    if (type === 'prive-appareil' && c.appareil === 'enedis') {
      const donnees = await privees.lire('enedis');
      const jours = Array.isArray(donnees?.jours) ? donnees.jours : [];
      const dernier = jours.at(-1);
      const recents = jours.slice(-30);
      return {
        ...(Number.isFinite(dernier?.wh) ? { energieJour: dernier.wh } : {}),
        ...(recents.length ? { energie30Jours: recents.reduce((total, jour) => total + (Number.isFinite(jour.wh) ? jour.wh : 0), 0) } : {}),
        ...(donnees?.demo === true ? { demo: true } : {}),
        ...(Array.isArray(donnees?.courbe?.points) ? { points: donnees.courbe.points.slice(-24).map((point) => ({ valeur: point.w })).filter((point) => Number.isFinite(point.valeur)) } : {}),
      };
    }
    if (type === 'prive-appareil') return privees.lire('appareil', c.appareil);
    if (type === 'prive-conteneurs') return privees.lire('conteneurs');
    if (type === 'prive-conteneurs-sante') return privees.lire('conteneurs-resume');
    if (type === 'prive-conteneur') return privees.lire('conteneur-detail', c.conteneur);
    if (type === 'prive-machines') return lireMachines({ historique: true });
    if (type === 'prive-services') return suiviServices.lire();
    if (type === 'prive-catalogue') return boutique
      ? boutique.lireServiceRiche(c.service, 'complet') : privees.lireServiceRiche(c.service, { format: 'complet' });
    if (type === 'prive-consommation') {
      const donnees = privees.energieMaison?.lire() ?? { maison: null };
      return { maison: donnees.maison };
    }
    if (type === 'prive-actualites') {
      const service = await ouvrirActualites();
      return service?.moteur.widget() ?? privees.lire('actualites');
    }
    if (type === 'prive-activite') return activite?.lireTableaux();
    if (type === 'prive-lectures') return privees.lire('lectures');
    if (type === 'prive-telechargements') return privees.lire('telechargements');
    return null;
  }
  async function lireModule(req, res, id, chemin, parametres) {
    const m = modules.get(id);
    if (!m?.lecturePublique || m.portee !== 'publique') return repondreErreur(res, 404);
    if (!['GET', 'HEAD'].includes(req.method)) return repondreErreur(res, 405);
    try {
      const signal = signalLectureModule(m);
      const source = await m.chargerSources();
      if (signal.aborted || modules.get(id) !== m) return repondreErreur(res, 404);
      const image = /^\/image\/([a-f0-9]{24})$/.exec(chemin);
      if (image && source.lireImagePublique) {
        const contenu = await source.lireImagePublique({ id: image[1], signal, ouvrir: m.lecture });
        if (signal.aborted || modules.get(id) !== m || !typesImages.has(contenu?.type) || !Buffer.isBuffer(contenu.octets)
          || !contenu.octets.length || contenu.octets.length > 3 * 1024 * 1024) return repondreErreur(res, 404);
        enTetesSecurite(res, { cache: 'no-store' });
        res.writeHead(200, { 'Content-Type': contenu.type, 'Content-Length': contenu.octets.length });
        return res.end(req.method === 'HEAD' ? undefined : contenu.octets);
      }
      const donnees = await source.lirePublique({ chemin, parametres, signal, ouvrir: m.lecture });
      if (signal.aborted || modules.get(id) !== m || donnees == null) return repondreErreur(res, 404);
      return repondreJson(res, 200, donnees, { 'Cache-Control': m.cacheLecturePublique });
    } catch (e) { return repondreErreur(res, [400, 404].includes(e?.statut) ? e.statut : 503); }
  }
  async function apiPublique(req, res, chemin, parametres) {
    const lien = /^\/api\/partage\/([A-Za-z0-9_-]{22})\/(info|acces|liste|fichier|zip)$/.exec(chemin);
    if (lien) return servirPartage(req, res, lien[1], lien[2]);
    if (chemin === '/health') {
      const entetes = { 'Cache-Control': 'no-store' };
      if (req.method === 'GET' && req.headers['x-iportail-diagnostic'] === '1' && connexionDirecteLocale(req)) {
        entetes['X-Iportail-Role'] = roleDemande;
      }
      return repondreJson(res, 200, { ok: true }, entetes);
    }
    const routeModule = /^\/api\/modules\/([a-z][a-z0-9-]*)(\/[a-z0-9/-]{1,120})?$/.exec(chemin);
    if (routeModule) return lireModule(req, res, routeModule[1], routeModule[2] ?? '/', parametres);
    if (chemin === '/api/modules') return repondreJson(res, 200, { modules: applicationsPubliques() }, { 'Cache-Control': 'no-store' });
    // Recherche universelle (#743) : contenus publics des apps qui déclarent `recherche` dans leur manifeste, sans session.
    if (chemin === '/api/recherche') return repondreRecherche(res, parametres.get('q'));
    if (chemin === '/api/disposition') {
      return repondreJson(res, 200, dispositionPublique(stockage.lire()), { 'Cache-Control': 'no-store' });
    }
    const routeVitrine = /^\/api\/vitrine\/([a-f0-9]{24})$/.exec(chemin);
    if (routeVitrine) {
      if (req.method !== 'GET' || role === 'public' || parametres.size) return repondreErreur(res, 404);
      const identifiant = routeVitrine[1];
      const placement = trouverWidgetVitrine(stockage.lire(), identifiant);
      if (!placement) return repondreErreur(res, 404);
      const cache = cacheVitrine.lire(identifiant);
      if (cache) return repondreJson(res, 200, cache, { 'Cache-Control': 'no-store' });
      try {
        const donnees = await cacheVitrine.partager(identifiant, () => lireDonneesVitrine(placement.widget));
        if (!donnees) return repondreErreur(res, 503);
        // La disposition peut changer pendant la lecture de la source : vérifier à nouveau
        // que ce même widget est toujours explicitement posé sur une page publique.
        const placementActuel = trouverWidgetVitrine(stockage.lire(), identifiant);
        if (!placementActuel || placementActuel.id !== placement.id) return repondreErreur(res, 404);
        const copie = presenterVitrine(placementActuel.widget, donnees);
        if (copie === null) return repondreErreur(res, 503);
        cacheVitrine.ecrire(identifiant, copie);
        return repondreJson(res, 200, copie, { 'Cache-Control': 'no-store' });
      } catch { return repondreErreur(res, 503); }
    }
    if (chemin === '/api/mentions-legales') {
      return repondreJson(res, 200, { ...lireMentions(), credits: donneesDefaut.creditsReglages, dateCredits: DATE_MENTIONS, licencePolices,
      }, { 'Cache-Control': 'private, no-store' });
    }
    const aliasLecture = /^\/api\/([a-z][a-z0-9-]*)(\/.*)?$/.exec(chemin);
    if (aliasLecture && aliasLecture[2] !== '/' && modules.get(aliasLecture[1])?.aliasLecturePublique) {
      return lireModule(req, res, aliasLecture[1], aliasLecture[2] ?? '/', parametres);
    }
    // Les placements historiques attendent une liste vide au retrait du lecteur.
    if (chemin === '/api/actualites' && !modules.has('actualites')) return repondreJson(res, 200, parametres.get('vue') === 'app'
      ? { demo: true, categories: [], sources: [], articles: [] } : { demo: true, elements: [] }, { 'Cache-Control': 'no-store' });
    let m = /^\/api\/medias\/([a-z]+)$/.exec(chemin);
    if (m) {
      try { return repondreJson(res, 200, await visiteur.medias(m[1]).lister(m[1]), { 'Cache-Control': 'private, max-age=30' }); }
      catch (e) { if (e.statut === 404) return repondreErreur(res, 404); signalerPanneWidget('[medias] ' + m[1] + ' : indisponible'); return repondreErreur(res, 503); }
    }
    m = /^\/api\/widget\/([a-z]+)(?:\/([a-z0-9-]+))?$/.exec(chemin);
    if (m) {
      return servirSourceWidget(res, m, visiteur.widgets(m[1]), 'private, max-age=15', projeterWidgetPublic);
    }
    m = /^\/api\/image\/([a-f0-9]{24})$/.exec(chemin);
    if (m) {
      try {
        const img = await visiteur.image(m[1]);
        if (!img) return repondreErreur(res, 404);
        enTetesSecurite(res, { cache: 'private, max-age=300' });
        res.writeHead(200, { 'Content-Type': img.type, 'Content-Length': img.octets.length });
        return res.end(req.method === 'HEAD' ? undefined : img.octets);
      } catch { signalerPanneWidget('[medias] image : indisponible'); return repondreErreur(res, 404); }
    }
    return null;
  }
  return { apiPublique };
}
