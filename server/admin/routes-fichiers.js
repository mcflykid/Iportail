// Routes privées de l’app Fichiers, servies après la barrière de session (#811).
import { repondreJson, repondreErreur, lireJson, creerLimiteur, surFermetureReponse } from '../securite.js';
import { NON_TRAITEE } from '../routes-commun.js';

export function creerRoutesFichiers(app) {
  const limiteurFichiers = creerLimiteur({ max: 120, fenetreMs: 60_000 });

  async function apresBarriere({ req, res, chemin, parametres, ip }) {
    const { fichiers, partages, urlPubliquePartage } = app;
    const fichiersRoute = /^\/admin\/api\/prive\/fichiers\/(etat|liste|contenu|dossier|renommer|deplacer|supprimer|envoi|reglages|recherche|recents|partages|partager|revoquer|copier|fichier|ecrire|corbeille|restaurer|purger)$/.exec(chemin);
    if (fichiersRoute) {
      const action = fichiersRoute[1];
      if (action === 'etat' && req.method === 'GET') return repondreJson(res, 200, { actif: Boolean(fichiers) }, { 'Cache-Control': 'no-store' });
      if (!fichiers) return repondreErreur(res, 404);
      if (!limiteurFichiers.verifier(ip).ok) return repondreErreur(res, 429);
      limiteurFichiers.echec(ip);
      try {
        const rel = parametres.get('chemin') ?? '';
        if (req.method === 'GET' && action === 'reglages') return repondreJson(res, 200, await fichiers.lireReglages(), { 'Cache-Control': 'no-store' });
        if (req.method === 'GET' && action === 'partages') return repondreJson(res, 200, { partages: await partages.lister(), urlPublique: urlPubliquePartage }, { 'Cache-Control': 'no-store' });
        if (req.method === 'GET' && action === 'corbeille') return repondreJson(res, 200, await fichiers.listerCorbeille(), { 'Cache-Control': 'no-store' });
        if (req.method === 'GET' && ['liste', 'recherche', 'recents'].includes(action)) return repondreJson(res, 200, action === 'liste' ? await fichiers.lister(rel) : await fichiers.chercher(rel, parametres.get('q') ?? '', { recents: action === 'recents', fermeture: (annuler) => surFermetureReponse(res, annuler) }), { 'Cache-Control': 'no-store' });
        if (req.method === 'GET' && action === 'contenu') {
          const f = await fichiers.lire(rel, { telecharger: parametres.get('telecharger') === '1', plage: req.headers.range });
          if (res.destroyed || req.socket.destroyed) return f.flux?.destroy();
          const entetes = { ...f.entetes, 'Cache-Control': 'no-store', 'Content-Length': f.fin - f.debut + 1 || 0 };
          if (f.partiel) entetes['Content-Range'] = `bytes ${f.debut}-${f.fin}/${f.taille}`;
          res.writeHead(f.partiel ? 206 : 200, entetes);
          if (!f.flux) return res.end();
          surFermetureReponse(res, () => f.flux.destroy());
          f.flux.on('error', () => res.destroy());
          return f.flux.pipe(res);
        }
        if (req.method === 'POST' && action === 'envoi') {
          const taille = Number(req.headers['content-length']);
          const r = await fichiers.televerser(parametres.get('dossier') ?? '', parametres.get('nom') ?? '', req, { taille, conflit: parametres.get('conflit') ?? 'refuser' });
          return repondreJson(res, 200, { ok: true, ...r }, { 'Cache-Control': 'no-store' });
        }
        if (req.method === 'POST') {
          const c = await lireJson(req, action === 'ecrire' ? 700 * 1024 : 8192);
          if (action === 'ecrire') return repondreJson(res, 200, { ok: true, ...(await fichiers.ecrireTexte(c?.chemin, c?.contenu, c?.modifie)) }, { 'Cache-Control': 'no-store' });
          if (action === 'restaurer') return repondreJson(res, 200, { ok: true, ...(await fichiers.restaurer(c?.nom)) }, { 'Cache-Control': 'no-store' });
          if (action === 'dossier') await fichiers.creerDossier(c?.chemin);
          else if (action === 'fichier') await fichiers.creerFichier(c?.chemin);
          else if (action === 'copier') await fichiers.copier(c?.chemin, c?.vers);
          else if (action === 'purger') await fichiers.purger(c?.nom);
          else if (action === 'renommer') await fichiers.renommer(c?.chemin, c?.nom);
          else if (action === 'deplacer') await fichiers.deplacer(c?.chemin, c?.vers);
          else if (action === 'supprimer') await fichiers.supprimer(c?.chemin);
          else if (action === 'reglages') await fichiers.ecrireReglages({ favoris: c?.favoris, style: c?.style, etiquette: c?.etiquette });
          else if (action === 'partager') { const lien = await partages.creer({ chemin: c?.chemin, duree: c?.duree, motDePasse: c?.motDePasse ?? '', limite: c?.limite ?? null }); return repondreJson(res, 200, { ...lien, url: urlPubliquePartage ? urlPubliquePartage + '/partage/' + lien.id : '' }, { 'Cache-Control': 'no-store' }); }
          else if (action === 'revoquer') await partages.revoquer(c?.id);
          else return repondreErreur(res, 405);
          return repondreJson(res, 200, { ok: true }, { 'Cache-Control': 'no-store' });
        }
        return repondreErreur(res, 405);
      } catch (e) {
        if (res.headersSent) return res.destroy();
        const statut = [400, 404, 409, 413, 416, 429, 507].includes(e?.statut) ? e.statut : 503;
        return repondreErreur(res, statut, statut === 503 ? 'Service indisponible.' : e.message);
      }
    }
    return NON_TRAITEE;
  }
  return { apresBarriere };
}
