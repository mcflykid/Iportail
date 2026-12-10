// Routes privées des services et des conteneurs, servies après la barrière de session (#811).
// L’en-tête X-Source-Non-Configuree reste posé avant les routes des conteneurs.
import { repondreJson, repondreErreur, lireJson } from '../securite.js';
import { conteneursAttendus, SERVICES_PRIVES } from '../disposition.js';
import { repondreDecouverte } from '../prive/decouverte-conteneurs.js';
import { NON_TRAITEE } from '../routes-commun.js';

export function creerRoutesServices(app) {

  async function apresBarriere({ req, res, chemin, parametres, ip, ouvert, routeDecouverte, suggestionsDocker }) {
    const { boutique, limiteurBoutique, ErreurSessionXbox, periodeCalendrier, privees, auth, essaiLocal, sansAuth,
      lireWidgetJournalise, lireMachines, signalerPreparationWidget, stockage, decouverteConteneurs, env,
      nomConteneurDetailValide, texteAppareil } = app;
    const boutiqueRoute = /^\/admin\/api\/prive\/boutique\/([a-z]+)(?:\/([a-z][a-z0-9-]{0,39}))?$/.exec(chemin);
    if (boutiqueRoute && boutique) {
      const [, action, id] = boutiqueRoute;
      const repondre = (donnees) => repondreJson(res, 200, donnees, { 'Cache-Control': 'no-store' });
      try {
        if (req.method === 'GET') {
          if (action === 'liste' && !id) return repondre({ services: await boutique.lister() });
          if (action === 'fiche' && id) return repondre(await boutique.fiche(id));
          if (action === 'service' && id) return repondre(await boutique.lire(id));
        }
        if (req.method === 'POST' && (id && ['acces', 'test'].includes(action))) {
          if (!limiteurBoutique.verifier(ip).ok) return repondreErreur(res, 429);
          // Les tests réussis consomment aussi le quota réseau.
          limiteurBoutique.echec(ip);
          const corps = await lireJson(req, id === 'xbox' ? 20 * 1024 : 8192);
          if (action === 'test') return repondre(await boutique.tester(id, corps?.champs));
          await boutique.modifierAcces(id, corps?.champs);
          return repondre({ ok: true });
        }
        return repondreErreur(res, 404);
      } catch (e) {
        const statut = [400, 404, 409, 413, 429, 503].includes(e?.statut) ? e.statut : 503;
        const message = statut === 503 && !(e instanceof ErreurSessionXbox) ? 'Service indisponible.' : e.message;
        return repondreJson(res, statut, { erreur: message },
          { 'Cache-Control': 'no-store' });
      }
    }
    const riche = /^\/admin\/api\/prive\/service-riche\/([a-z]+)$/.exec(chemin)?.[1];
    if (chemin === '/admin/api/prive/sorties' && (parametres.has('debut') || parametres.has('fin'))) {
      if (req.method !== 'GET') { res.setHeader('Allow', 'GET'); return repondreErreur(res, 405); }
      const fenetre = periodeCalendrier(parametres);
      if (!fenetre) return repondreErreur(res, 400);
      try {
        const donnees = await privees.lireCalendrier(fenetre, boutique && ((nom) => boutique.lireServiceRiche(nom, fenetre)));
        if (!auth.session(req, { passif: true }) && !ouvert) return repondreErreur(res, 401);
        if (donnees.demo && !(essaiLocal(req) && (!ouvert || sansAuth))) return repondreErreur(res, 503);
        return repondreJson(res, 200, donnees, { 'Cache-Control': 'no-store, private' });
      } catch { return repondreErreur(res, 503); }
    }
    if (req.method === 'GET' && (riche || chemin === '/admin/api/prive/machines')) {
      const format = parametres.get('format') ?? 'complet';
      if (parametres.size > (parametres.has('format') ? 1 : 0) || !['compact', 'complet'].includes(format)) {
        return repondreErreur(res, 400);
      }
      try {
        const demonstration = essaiLocal(req) && (!ouvert || sansAuth);
        const source = riche ? (SERVICES_PRIVES.includes(riche) ? riche : 'service-riche') : 'machines';
        const donnees = await lireWidgetJournalise(source, () => riche
          ? (boutique ? boutique.lireServiceRiche(riche, format) : privees.lireServiceRiche(riche, { format }))
          : lireMachines({ historique: format === 'complet', demonstration }));
        if (donnees.demo && !demonstration) return repondreErreur(res, 503);
        return repondreJson(res, 200, donnees, { 'Cache-Control': 'no-store' });
      } catch (erreur) {
        if (signalerPreparationWidget(res, erreur)) return;
        return repondreErreur(res, erreur?.statut === 404 ? 404 : 503);
      }
    }
    if (suggestionsDocker) {
      if (req.method !== 'GET') return repondreErreur(res, 405);
      if (parametres.size) return repondreErreur(res, 400);
      try {
        const detectees = await privees.lireSuggestionsDocker?.() ?? [];
        const dejaSuivis = new Set(conteneursAttendus(stockage.lire()));
        const suggestions = detectees.filter(({ id }) => !dejaSuivis.has(id));
        return repondreJson(res, 200, { suggestions }, { 'Cache-Control': 'no-store' });
      } catch { return repondreErreur(res, 503); }
    }
    if (routeDecouverte) return repondreDecouverte(decouverteConteneurs, req, res, routeDecouverte[1], parametres);
    const prefixeConteneur = '/admin/api/prive/conteneur/';
    const resumeConteneurs = chemin === '/admin/api/prive/conteneurs-resume';
    // Sans socket de lecture, l’interface distingue « non configurée » d’une panne et renvoie vers le guide.
    // L’essai local garde sa démonstration.
    if (!env.DOCKER_SOCKET && req.method === 'GET' && !(essaiLocal(req) && (!ouvert || sansAuth))
      && (resumeConteneurs || chemin === '/admin/api/prive/conteneurs' || chemin.startsWith(prefixeConteneur))) {
      res.setHeader('X-Source-Non-Configuree', 'docker');
    }
    if (req.method === 'GET' && (resumeConteneurs || chemin.startsWith(prefixeConteneur))) {
      const nom = resumeConteneurs ? undefined : chemin.slice(prefixeConteneur.length);
      if (!resumeConteneurs && !nomConteneurDetailValide(nom)) return repondreErreur(res, 404);
      try {
        const donnees = resumeConteneurs ? await privees.lire('conteneurs-resume') : await privees.lire('conteneur-detail', nom);
        if (donnees.demo && !(essaiLocal(req) && (!ouvert || sansAuth))) return repondreErreur(res, 503);
        const nomServeur = resumeConteneurs ? texteAppareil(env.SERVEUR_NOM) : null;
        return repondreJson(res, 200, nomServeur ? { ...donnees, nomServeur } : donnees, { 'Cache-Control': 'no-store' });
      } catch (e) {
        return repondreErreur(res, e?.statut === 404 ? 404 : 503);
      }
    }
    const mp = /^\/admin\/api\/prive\/(conteneurs|service\/([a-z]+))$/.exec(chemin);
    if (mp && req.method === 'GET') {
      const nom = mp[1] === 'conteneurs' ? 'conteneurs' : 'service', arg = mp[2];
      if (nom === 'service' && !SERVICES_PRIVES.includes(arg)) return repondreErreur(res, 404);
      try {
        const donnees = await lireWidgetJournalise(arg ?? nom, async () => {
          const boutiqueConfiguree = nom === 'service' ? await boutique?.lire(arg, { legacy: true }) : null;
          return boutiqueConfiguree ?? privees.lire(nom, arg);
        });
        return repondreJson(res, 200, donnees, { 'Cache-Control': 'no-store' });
      }
      catch (e) {
        if (signalerPreparationWidget(res, e)) return;
        return repondreErreur(res, 503, e instanceof ErreurSessionXbox ? e.message : '');
      }
    }
    return NON_TRAITEE;
  }
  return { apresBarriere };
}
