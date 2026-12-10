// API publique en lecture seule : partages, santé, disposition publique, vitrine, météo, actualités, médias (#811).
import { CADENCES } from '../../web/public/cadences-sources.js';
import { enTetesSecurite, repondreJson, repondreErreur } from '../securite.js';
import donneesDefaut from '../../data/disposition.defaut.json' with { type: 'json' };
import { creerCacheVitrine, presenterVitrine, projeterWidgetPublic, trouverWidgetVitrine } from '../vitrine.js';

export function creerApiPublique(app) {
  const { supervision, privees, lireMachines, suiviServices, boutique, ouvrirActualites, activite, servirPartage,
    connexionDirecteLocale, roleDemande, applicationsPubliques, repondreRecherche, dispositionPublique, stockage, role,
    lireMentions, licencePolices, meteo, vigilance, modules, visiteur, signalerPanneWidget, servirSourceWidget } = app;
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
  async function apiPublique(req, res, chemin, parametres) {
    const { actualites } = app;   // promesse paresseuse du moteur d’actualités : lue à chaque requête
    const lien = /^\/api\/partage\/([A-Za-z0-9_-]{22})\/(info|acces|liste|fichier|zip)$/.exec(chemin);
    if (lien) return servirPartage(req, res, lien[1], lien[2]);
    if (chemin === '/health') {
      const entetes = { 'Cache-Control': 'no-store' };
      if (req.method === 'GET' && req.headers['x-iportail-diagnostic'] === '1' && connexionDirecteLocale(req)) {
        entetes['X-Iportail-Role'] = roleDemande;
      }
      return repondreJson(res, 200, { ok: true }, entetes);
    }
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
      return repondreJson(res, 200, { ...lireMentions(), credits: donneesDefaut.creditsReglages, licencePolices,
      }, { 'Cache-Control': 'private, no-store' });
    }
    if (chemin === '/api/meteo') {
      const [v, alertes] = await Promise.all([meteo.lire(), vigilance?.()]);
      if (!v && !alertes?.length) return repondreErreur(res, 503);
      const resultat = vigilance ? { ...(v ?? { ville: 'Paris', temperature: null }),
        vigilance: alertes, vigilanceLieu: vigilance.lieu, vigilanceDepartement: vigilance.departement } : v;
      // Le cache de la source conserve la mesure. L’âge HTTP est recalculé à chaque réponse.
      return repondreJson(res, 200, resultat, { 'Cache-Control': 'private, no-store' });
    }
    if (chemin === '/api/actualites') {
      try {
        const service = await actualites;
        if (!service && modules.has('actualites') && role !== 'public') return repondreErreur(res, 503);
        const vueApp = parametres.get('vue') === 'app';
        const publication = vueApp && modules.has('actualites') && parametres.has('recherche')
          ? await modules.get('actualites').chargerSources() : null;
        const recherche = publication?.recherchePublication(parametres);
        let donnees = service ? await service.moteur.publication.lister(vueApp, recherche)
          : modules.has('actualites') ? (await modules.get('actualites').chargerSources())[vueApp ? 'applicationDemo' : 'actualitesDemo']
            : vueApp ? { demo: true, categories: [], sources: [], articles: [] } : { demo: true, elements: [] };
        if (!service && recherche) donnees = publication.chercherPublication(donnees, recherche);
        return repondreJson(res, 200, donnees, { 'Cache-Control': 'no-store' });
      } catch (e) { return repondreErreur(res, e?.statut === 400 ? 400 : 503); }
    }
    const articleActualites = /^\/api\/actualites\/article\/([a-f0-9]{24})$/.exec(chemin);
    if (articleActualites) {
      try {
        const service = await actualites;
        if (!service && modules.has('actualites') && role !== 'public') return repondreErreur(res, 503);
        const id = articleActualites[1];
        const article = service ? await service.moteur.publication.lire(id)
          : modules.has('actualites') ? (await modules.get('actualites').chargerSources()).articleDemo(id) : null;
        return article ? repondreJson(res, 200, article, { 'Cache-Control': 'no-store' }) : repondreErreur(res, 404);
      } catch (e) { return repondreErreur(res, e.statut === 404 ? 404 : 503); }
    }
    const imageActualites = /^\/api\/actualites\/image\/([a-f0-9]{24})$/.exec(chemin);
    if (imageActualites) {
      const service = await actualites;
      return service ? service.servirImage(req, res, service.moteur.publication.image(imageActualites[1]))
        : repondreErreur(res, 404);
    }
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
